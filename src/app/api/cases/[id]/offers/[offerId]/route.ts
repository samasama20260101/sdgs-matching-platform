// 申し出を選ぶ / 今回は見送る(盤 14)。中心からの招待は、招かれた団体が受けたあと(PENDING + invited_by_offer_id)に相談する側が同意する(盤 15)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { MAX_SUPPORTERS_PER_CASE } from '@/lib/domain/offers'
import { postSystemMessage } from '@/lib/server/systemMessages'
import { notifyWithContact } from '@/lib/server/organizationContact'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { organizationsAbleToSupport } from '@/lib/server/offerStanding'
import { escalateSoon } from '@/lib/server/unmatchedCases'

const schema = z.object({ action: z.enum(['accept', 'decline']) })

export async function POST(request: Request, { params }: { params: Promise<{ id: string; offerId: string }> }) {
  const { id, offerId } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id) || !isUuid(offerId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })

  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access || access.role !== 'CONSULTEE') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!access.canDecide) return NextResponse.json({ error: '担当の人だけが選べます', code: 'NOT_ASSIGNEE' }, { status: 403 })

  const { data: offer, error } = await supabaseAdmin.from('offers').select('id, case_id, status, supporter_kind, supporter_organization_id').eq('id', offerId).maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!offer || offer.case_id !== id) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // 招かれた団体がまだ受けていない招待(INVITED)は、相談する側からは選べない
  if (offer.status === 'INVITED') return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (parsed.data.action === 'decline') {
    // 見送っても、相手に理由は伝わらない(盤 14)
    const { error: declineError } = await supabaseAdmin.rpc('decline_offer', { p_offer_id: offerId, p_user_id: auth.appUser.id })
    if (declineError) {
      console.error('[api/cases/offers] decline:', declineError)
      return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    }
    // 最後の申し出を見送ったら、申し出がない相談としてもう一度知らせる
    after(() => escalateSoon([id]))
    return NextResponse.json({ ok: true })
  }

  // 申し出たあとに契約が終わった・停止された団体は、新しく支え始められない(#212)
  if (offer.supporter_kind === 'ORGANIZATION') {
    const organizationId = offer.supporter_organization_id as string
    const able = await organizationsAbleToSupport([organizationId]).catch((e: unknown) => { console.error('[api/cases/offers] standing:', e); return null })
    if (!able) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    if (!able.has(organizationId)) return NextResponse.json({ error: 'この団体は、いま支援を始められません', code: 'SUPPORTER_UNAVAILABLE' }, { status: 409 })
  }

  // 本人の相談では持ち主、会社・地域・代理の相談では担当者として選ぶ(DB の関数が確かめる)
  const actor = access.caseRow.subject_type === 'PERSON' && access.caseRow.owner_user_id ? access.caseRow.owner_user_id : auth.appUser.id
  const { data: result, error: rpcError } = await supabaseAdmin.rpc('accept_sos_offer', {
    p_offer_id: offerId,
    p_sos_user_id: actor,
    p_max_accepted: MAX_SUPPORTERS_PER_CASE,
  })
  if (rpcError) {
    console.error('[api/cases/offers] accept:', rpcError)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const r = result as { ok?: boolean; error?: string; accepted_order?: number }
  if (!r.ok) {
    const status = r.error === 'MAX_REACHED' ? 409 : r.error === 'FORBIDDEN' ? 403 : 409
    return NextResponse.json({ error: '選べませんでした', code: r.error }, { status })
  }
  const { data: accepted } = await supabaseAdmin.from('offers').select('invited_by_offer_id').eq('id', offerId).single()
  if (accepted?.invited_by_offer_id) await postSystemMessage(id, auth.appUser.id, 'joined')
  after(async () => {
    const { data: o } = await supabaseAdmin.from('offers').select('created_by_user_id, supporter_user_id').eq('id', offerId).single()
    // 団体の申し出は、受け持つメンバー(#118)と、団体の連絡先のメール(#229)に知らせる
    const to = o ? offerMemberUserId({ supporter_user_id: o.supporter_user_id as string | null, created_by_user_id: o.created_by_user_id as string | null }) : null
    await notifyWithContact(to ? [to] : [], offer.supporter_kind === 'ORGANIZATION' ? (offer.supporter_organization_id as string) : null, 'CHOSEN').catch((e) => console.error('[api/cases/offers] notify', e))
  })
  return NextResponse.json({ ok: true, acceptedOrder: r.accepted_order })
}
