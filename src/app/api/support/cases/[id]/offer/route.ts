// 支える｜申し出る(POST)・取り下げる(DELETE)。申し出は1件の相談に1つの顔で1件。メッセージ必須(盤 05「メッセージを添えて申し出る」)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireFace } from '@/lib/server/supportAuth'
import { loadSupportCase } from '@/lib/server/supportCases'
import { OFFER_MESSAGE_MAX } from '@/lib/domain/offers'
import { notifyConsultees } from '@/lib/server/organizationContact'
import { sendLeadNoticesSoon } from '@/lib/server/leadNotices'
import { escalateSoon } from '@/lib/server/unmatchedCases'

const postSchema = z.object({
  face: z.string(),
  message: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(OFFER_MESSAGE_MAX)),
})
const deleteSchema = z.object({ face: z.string(), reason: z.string().max(500).optional() })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = postSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: `メッセージを1〜${OFFER_MESSAGE_MAX}文字で書いてください`, code: 'INVALID' }, { status: 400 })
  const auth = await requireFace(request, body.data.face)
  if ('response' in auth) return auth.response
  const loaded = await loadSupportCase(auth.rf, id).catch(() => null)
  if (!loaded || !loaded.caseRow) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!loaded.item.canOffer) {
    const code = auth.rf.face.kind === 'INDIVIDUAL' && !auth.rf.phoneVerified ? 'PHONE_REQUIRED' : 'CANNOT_OFFER'
    return NextResponse.json({ error: 'この相談には申し出られません', code }, { status: 409 })
  }
  const individual = auth.rf.face.kind === 'INDIVIDUAL'
  const row = {
    case_id: id,
    supporter_kind: individual ? 'INDIVIDUAL' : 'ORGANIZATION',
    supporter_user_id: auth.userId,
    supporter_organization_id: auth.rf.face.kind === 'ORGANIZATION' ? auth.rf.face.organizationId : null,
    created_by_user_id: auth.userId,
    message: body.data.message,
    status: 'PENDING',
    accepted_order: null,
    declined_at: null,
    withdrawn_at: null,
    withdrawal_reason: null,
    updated_at: new Date().toISOString(),
  }
  // 取り下げた・見送られた申し出は出し直せる(同じ行を使う)
  if (loaded.mine && ['WITHDRAWN', 'DECLINED'].includes(loaded.mine.status)) {
    // 読んだあとに、もう出し直されて選ばれていることがある。選ばれた申し出を待っている状態に戻さない
    const { data: again, error } = await supabaseAdmin.from('offers').update(row).eq('id', loaded.mine.id).in('status', ['WITHDRAWN', 'DECLINED']).select('id').maybeSingle()
    if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    if (!again) return NextResponse.json({ error: 'もう申し出ています', code: 'ALREADY' }, { status: 409 })
    after(() => notifyConsultees(id, 'NEW_OFFER').catch((e) => console.error('[api/support/offer] notify', e)))
    return NextResponse.json({ id: loaded.mine.id })
  }
  const { data, error } = await supabaseAdmin.from('offers').insert(row).select('id').single()
  if (error) {
    if (error.code === '23505') return NextResponse.json({ error: 'もう申し出ています', code: 'ALREADY' }, { status: 409 })
    console.error('[api/support/offer]', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  after(() => notifyConsultees(id, 'NEW_OFFER').catch((e) => console.error('[api/support/offer] notify', e)))
  return NextResponse.json({ id: data.id })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = deleteSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const auth = await requireFace(request, body.data.face)
  if ('response' in auth) return auth.response
  const loaded = await loadSupportCase(auth.rf, id).catch(() => null)
  const mine = loaded?.mine
  if (!loaded?.caseRow || !mine || !['PENDING', 'ACCEPTED'].includes(mine.status)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // 取り下げと後始末(理由の確かめ・やりとりの知らせ・受付中に戻す)は、相談の行に鍵をかけて DB で一度に行う。相談者が選ぶのと重なることがある(migrations/v2_36)
  const { data, error } = await supabaseAdmin.rpc('withdraw_offer', { p_offer_id: mine.id, p_user_id: auth.userId, p_reason: body.data.reason ?? null })
  if (error) {
    console.error('[api/support/offer] withdraw', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const result = data as { ok?: boolean; error?: string }
  if (result.ok) {
    after(() => Promise.all([escalateSoon([id]), sendLeadNoticesSoon()]))
    return NextResponse.json({ ok: true })
  }
  if (result.error === 'REASON_REQUIRED') return NextResponse.json({ error: '理由を書いてください', code: 'REASON_REQUIRED' }, { status: 400 })
  if (result.error === 'REPORT_PENDING') return NextResponse.json({ error: '解決の報告への返事を待っています', code: 'REPORT_PENDING' }, { status: 409 })
  if (result.error === 'CASE_NOT_ACTIVE') return NextResponse.json({ error: 'この相談は終わっています', code: 'CASE_NOT_ACTIVE' }, { status: 409 })
  return NextResponse.json({ error: 'Not found' }, { status: 404 })
}
