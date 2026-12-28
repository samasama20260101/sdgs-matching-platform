// 届けた相談への書き足し(#193、2026-12-09 岡本さん)。POST { body }: 提案が 0 件の受付中の相談に、相談を決められる人が書き足す。
// 書き足せるかと字数・回数の上限は src/lib/domain/caseAddenda.ts。追記だけで、元の文と前の書き足しは変えない(届けたあとは直せない)。
// 書き足しを合わせて分類し直し(緊急・機微は上げる方向だけ。18歳未満の印は変えない。intake.ts の raiseWithAddendum)、提案を作り直す。
// 緊急・機微に上がったときは運営に知らせる(番号と上がった判定だけ。opsNotifyFormat.ts の CASE_RAISED)。
// 経路は相談を届けるとき(/api/cases の POST)と同じ: 分類は応答の前に待ち(最大 15 秒。AI が使えなければ機微)、提案は応答のあと(after)で作る。
// Workers は応答のあとの処理を 30 秒で打ち切るので、分類(最大 20 秒)と提案(埋め込み 8 秒 + AI 20 秒)を両方 after に入れない。
// AI に渡す相談文は caseAi・suggestions の中で maskPii と fenceConsultation を通す
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { classifyConsultation } from '@/lib/server/caseAi'
import { classificationRecordFor } from '@/lib/ai/prompts/classifyCase'
import { loadAddenda } from '@/lib/server/caseAddenda'
import { generateSuggestions } from '@/lib/server/suggestions'
import { notifyOps } from '@/lib/server/opsNotify'
import { escalateSoon } from '@/lib/server/unmatchedCases'
import { addendumBlocker, sanitizeAddendum } from '@/lib/domain/caseAddenda'
import { caseBodyForAi, optionsFor, raiseWithAddendum } from '@/lib/domain/intake'
import { normalizeReasons } from '@/lib/domain/sensitivity'
import { findSubmitted, insertOnce, submissionKeyOf } from '@/lib/server/submission'

const postSchema = z.object({ body: z.string() })

function serverError(where: string, error: unknown) {
  console.error(`[api/cases/:id/addenda] ${where}:`, error)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

const conflict = () => NextResponse.json({ error: 'ほかの操作と重なりました。読み直してください', code: 'CONFLICT' }, { status: 409 })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = postSchema.safeParse(await request.json().catch(() => null))
  const body = parsed.success ? sanitizeAddendum(parsed.data.body) : null
  if (!body) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access || access.role !== 'CONSULTEE') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const c = access.caseRow

  let addenda: Awaited<ReturnType<typeof loadAddenda>>
  try {
    addenda = await loadAddenda(id)
  } catch (e) {
    return serverError('addenda', e)
  }
  const [{ data: meta, error: metaError }, { count: suggestionCount, error: countError }] = await Promise.all([
    supabaseAdmin.from('cases').select('suggestions_generated_at, sensitive_reasons, ai_sdg_suggestion').eq('id', id).single(),
    supabaseAdmin.from('case_suggestions').select('case_id', { count: 'exact', head: true }).eq('case_id', id),
  ])
  if (metaError) return serverError('meta', metaError)
  if (countError) return serverError('count', countError)
  // 返事が届かずに押し直された書き足しは、もう受けてある。書き足すと「まだ書き足せない」状態になるので、書き足せるかより先に見る
  const submissionKey = await submissionKeyOf(request, 'addendum', auth.appUser.id, { caseId: id, body })
  try {
    if (await findSubmitted('case_addenda', submissionKey)) return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError('submission', e)
  }
  const blocker = addendumBlocker({
    canDecide: access.canDecide,
    status: c.status,
    suggestionsGenerated: Boolean(meta.suggestions_generated_at),
    suggestionCount: suggestionCount ?? 0,
    addendumCount: addenda.length,
  })
  if (blocker === 'NOT_DECIDER') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (blocker) return NextResponse.json({ error: '書き足せません', code: blocker }, { status: 409 })

  // 元の文と前の書き足しに、今回の書き足しを合わせて分類し直す(保存する前に。届けるときと同じ)
  const intake = c.intake_qna ?? {}
  const text = caseBodyForAi({ description: c.description_free, since: intake.since, wish: intake.wish, addenda: [...addenda.map((a) => a.body), body] })
  const classified = await classifyConsultation(c.subject_type, text)
  if (!classified.ok) console.error(`[api/cases/:id/addenda] classification unavailable (${classified.code}); treating as sensitive`)
  const raised = raiseWithAddendum({
    subject: c.subject_type,
    currentIndicatorIds: intake.indicators ?? [],
    indicatorSource: intake.indicator_source,
    urgency: c.urgency,
    isSensitive: c.is_sensitive,
    reasons: normalizeReasons(meta.sensitive_reasons),
    text,
    ai: classified.ok ? { ok: true, indicatorIds: classified.indicators.map((i) => i.id), urgent: classified.urgent, sensitive: classified.sensitive } : { ok: false },
  })
  const texts = new Map(optionsFor(c.subject_type).map((o) => [o.id, o.text]))
  const seq = addenda.length + 1
  // 分類できたら記録を書き替える。断られたときは、記録がまだ無い相談にだけ断りの記録を残す(#198。毎日の分類し直しから外す)
  const record = classificationRecordFor(classified, new Date(), { addenda: seq, current: meta.ai_sdg_suggestion })

  // 書き足しを置く前に、相談の判定(上げる方向だけ)を書き、提案を作り終えた印を外す。
  // 先に判定を上げるので、機微にかかわる書き足しが、機微になる前の相談として支え手に見えることはない。
  // 読んだときのまま(受付中・作り終えた印あり・機微と緊急が同じ)のときだけ書く: 同時に書き足した 2 つ目と、
  // その間に運営が機微を直した・毎日の処理が上げた相談は、古い判定で上書きせずに断る
  let update = supabaseAdmin
    .from('cases')
    .update({
      urgency: raised.urgency,
      is_sensitive: raised.isSensitive,
      sensitive_reasons: raised.sensitiveReasons,
      ...(raised.replacedIndicators
        ? { intake_qna: { ...intake, indicators: raised.indicatorIds, indicator_texts: raised.indicatorIds.map((code) => texts.get(code) ?? code), indicator_source: 'AI' } }
        : {}),
      ...(record ? { ai_sdg_suggestion: record } : {}),
      suggestions_generated_at: null,
    })
    .eq('id', id)
    .eq('status', 'OPEN')
    .eq('is_sensitive', c.is_sensitive)
    .not('suggestions_generated_at', 'is', null)
  update = c.urgency === null ? update.is('urgency', null) : update.eq('urgency', c.urgency)
  const { data: updated, error: updateError } = await update.select('id').maybeSingle()
  if (updateError) return serverError('update', updateError)
  if (!updated) return conflict()

  // 書き足せたあとの続き。行を入れた 1 回だけ動き、応答は待たない(submission.ts)
  const followUp = async () => {
    const aiIndicators = classified.ok ? classified.indicators.filter((i) => raised.aiIndicatorIds.includes(i.id)) : []
    if (aiIndicators.length > 0) {
      const { error: ciError } = await supabaseAdmin.from('case_indicators').upsert(
        aiIndicators.map((i) => ({ case_id: id, indicator_code: i.id, source: 'AI', status: 'PROPOSED', confidence: i.confidence, reason: i.reason })),
        { onConflict: 'case_id,indicator_code,source', ignoreDuplicates: true },
      )
      if (ciError) console.error('[api/cases/:id/addenda] case_indicators:', ciError)
    }
    await Promise.all([
      // 提案を作り直す(画面は作り終えるまで待つ。作れなければ画面を開いたときと毎日の処理が作る)
      generateSuggestions(id).catch((e) => console.error('[api/cases/:id/addenda] suggestions:', e)),
      // 書き足しで緊急・機微に上がったら、運営に知らせる(届けたときの知らせと同じ経路。番号と上がった判定だけで、本文は載せない)。上がらなかったときは知らせない
      raised.raised.urgent || raised.raised.sensitive
        ? notifyOps({
          kind: 'CASE_RAISED',
          displayId: c.display_id,
          caseId: id,
          urgent: raised.raised.urgent,
          sensitive: raised.raised.sensitive,
          aiUnavailable: !classified.ok,
        })
        : undefined,
      // 機微になると個人の支え手の申し出が選べなくなり、申し出のない相談になることがある
      raised.raised.sensitive ? escalateSoon([id]) : undefined,
    ])
  }

  // 回数の上限は DB も持つ(case_addenda の seq は 1〜3 で、相談ごとに重ならない)
  try {
    await insertOnce('case_addenda', { case_id: id, seq, body, created_by_user_id: auth.appUser.id }, submissionKey, followUp)
  } catch (e) {
    // 提案を作り終えた印は外れたままなので、画面を開いたときに作り直す(書き足しのない提案になるだけで、判定は下がらない)
    const code = (e as { code?: string }).code
    if (code === '23505' || code === '23514') return conflict()
    return serverError('insert', e)
  }
  return NextResponse.json({ ok: true })
}
