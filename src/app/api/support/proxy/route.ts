// 代理で相談を登録する(盤 23)。承認された支援団体の一員だけ。本人の同意を得てから登録し、登録した人の名前は支援団体の記録に残る。
// 本人がスマホを持ったら引き継ぎコードで自分の相談にできる。それまで申し出とやりとりは、この支援団体の「代理の相談」に届く。
// 困りごとは選ばない。相談者が届けるときと同じく、保存する前に AI が分類する(#133、src/lib/server/caseAi.ts)
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireFace } from '@/lib/server/supportAuth'
import { assessIntake, optionsFor, provisionalTitle } from '@/lib/domain/intake'
import { issueHandoverCode } from '@/lib/server/handover'
import { notifyOps } from '@/lib/server/opsNotify'
import { classifyConsultation } from '@/lib/server/caseAi'
import { classificationRecordFor } from '@/lib/ai/prompts/classifyCase'
import { generateSuggestions } from '@/lib/server/suggestions'
import { municipalityAllowed } from '@/lib/server/municipalities'
import { proxyCaseSchema } from '@/lib/validation/proxy'
import { findSubmitted, insertOnce, submissionKeyOf } from '@/lib/server/submission'

// コードはここで返す(DB にはハッシュしかない)。保存できなかったコードは渡さない: 画面は失敗と出し、押し直すと同じ相談のコードを保存し直して返す
async function registered(c: { id: string; display_id: string }, userId: string, submissionKey: string | null) {
  try {
    const { code, expiresAt } = await issueHandoverCode(c.id, userId, submissionKey)
    return NextResponse.json({ id: c.id, displayId: c.display_id, code, expiresAt })
  } catch (e) {
    console.error('[api/support/proxy] handover', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const parsed = proxyCaseSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const input = parsed.data
  const auth = await requireFace(request, input.face)
  if ('response' in auth) return auth.response
  if (auth.rf.face.kind !== 'ORGANIZATION' || !auth.rf.face.organizationApproved) {
    return NextResponse.json({ error: '代理の登録は、運営が承認した支援団体のメンバーだけができます', code: 'NOT_ALLOWED' }, { status: 403 })
  }
  // 市区町村は、選んだ都道府県の中のものだけ(本人が登録するときと同じ。#173)
  try {
    if (!(await municipalityAllowed(input.municipalityCode, input.country, input.regionCode))) {
      return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
    }
  } catch (e) {
    console.error('[api/support/proxy] municipality', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const orgId = auth.rf.face.organizationId
  // 返事が届かずに押し直された登録には、1 回目の結果を返す
  const submissionKey = await submissionKeyOf(request, 'proxy', auth.userId, input)
  try {
    const first = await findSubmitted('cases', submissionKey)
    if (first) return registered(first, auth.userId, submissionKey)
  } catch (e) {
    console.error('[api/support/proxy] submission', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const classified = await classifyConsultation('PERSON', input.words)
  if (!classified.ok) console.error(`[api/support/proxy] classification unavailable (${classified.code}); treating as sensitive`)
  const assessment = assessIntake({
    subject: 'PERSON',
    text: input.words,
    personIsMinor: input.isMinor,
    organizationPopulation: null,
    ai: classified.ok ? { ok: true, indicatorIds: classified.indicators.map((i) => i.id), urgent: classified.urgent, sensitive: classified.sensitive } : { ok: false },
  })
  const indicatorIds = assessment.indicatorIds
  const texts = new Map(optionsFor('PERSON').map((o) => [o.id, o.text]))
  const now = new Date().toISOString()

  // 保存できたあとの続き。行を入れた 1 回だけ動き、応答は待たない(submission.ts)
  const followUp = async (c: { id: string; display_id: string }) => {
    const aiIndicators = classified.ok ? classified.indicators.filter((i) => indicatorIds.includes(i.id)) : []
    if (aiIndicators.length > 0) {
      const { error: ciError } = await supabaseAdmin.from('case_indicators').insert(
        aiIndicators.map((i) => ({ case_id: c.id, indicator_code: i.id, source: 'AI', status: 'PROPOSED', confidence: i.confidence, reason: i.reason })),
      )
      if (ciError) console.error('[api/support/proxy] case_indicators', ciError)
    }
    const { error: logError } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.userId, organization_id: orgId, action: 'case.proxy_register', target_table: 'cases', target_id: c.id, metadata: { display_id: c.display_id } })
    if (logError) console.error('[api/support/proxy] audit', logError)
    const { data: proxyOrg } = await supabaseAdmin.from('organizations').select('name').eq('id', orgId).maybeSingle()
    await Promise.all([
      // 相談に合う支援団体の提案。本人が届けたとき(api/cases)と同じく、ここで作る
      generateSuggestions(c.id).catch((e) => console.error('[api/support/proxy] suggestions:', e)),
      notifyOps({
        kind: 'NEW_CASE',
        displayId: c.display_id,
        caseId: c.id,
        subjectType: 'PERSON',
        subjectName: null,
        urgent: assessment.urgency === 'High',
        sensitive: assessment.isSensitive,
        minor: assessment.isMinor,
        aiUnavailable: !classified.ok,
        indicators: indicatorIds,
        entryChannel: 'PROXY',
        entryCode: null,
        proxyName: (proxyOrg?.name as string | undefined) ?? null,
        locale: input.locale,
        country: input.country,
      }),
    ])
  }

  let created
  try {
    created = await insertOnce('cases', {
      owner_user_id: null,
      assignee_user_id: auth.userId,
      proxy_organization_id: orgId,
      proxy_by_user_id: auth.userId,
      proxy_consented_at: now,
      subject_type: 'PERSON',
      title: (classified.ok && classified.title) || provisionalTitle('PERSON', indicatorIds, input.words),
      description_free: input.words,
      urgency: assessment.urgency,
      status: 'OPEN',
      visibility: 'LISTED',
      intake_qna: { version: 4, indicators: indicatorIds, indicator_texts: indicatorIds.map((id) => texts.get(id) ?? id), indicator_source: 'AI', proxy_display_name: input.displayName, locale: input.locale },
      region_country: input.country,
      region_code: input.regionCode ?? null,
      municipality_code: input.municipalityCode ?? null,
      locale: input.locale,
      is_minor: assessment.isMinor,
      is_sensitive: assessment.isSensitive,
      sensitive_reasons: assessment.sensitiveReasons,
      affected_population: 1,
      entry_channel: 'PROXY',
      // 分類できなかった相談は null(毎日の処理が分類し直す)。断られた相談は断りの記録(#198)
      ai_sdg_suggestion: classificationRecordFor(classified, new Date()),
    }, submissionKey, followUp)
  } catch (e) {
    console.error('[api/support/proxy]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return registered(created, auth.userId, submissionKey)
}
