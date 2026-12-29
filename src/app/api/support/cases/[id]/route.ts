// 支える｜相談の詳細(盤 22 から開く)。見える範囲は visibility.ts で決める。中身は名前や連絡先をもともと持たない
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/validation'
import { requireFace } from '@/lib/server/supportAuth'
import { loadSupportCase, type ResolvedFace } from '@/lib/server/supportCases'
import type { OfferRow } from '@/lib/server/caseAccess'
import { supabaseAdmin } from '@/lib/supabase/server'
import { myOrgRole } from '@/lib/server/orgAccess'
import { canChangeCaseMember, isMemberChangeableOffer } from '@/lib/domain/caseMember'
import { leadHandedAt } from '@/lib/domain/offers'
import { loadAddenda, loadOutcome } from '@/lib/server/caseAddenda'

// 団体の申し出を受け持つメンバー(#118)。替えられる人には、替える相手(団体の今いるメンバー)も返す
async function caseMember(rf: ResolvedFace, userId: string, mine: OfferRow | null) {
  if (rf.face.kind !== 'ORGANIZATION' || !mine || !isMemberChangeableOffer(mine.status)) return null
  const organizationId = rf.face.organizationId
  const [role, { data: memberships }, { data: current }] = await Promise.all([
    myOrgRole(userId, organizationId),
    supabaseAdmin.from('organization_memberships').select('user_id, users!organization_memberships_user_id_fkey(display_name)').eq('organization_id', organizationId).eq('status', 'ACTIVE').order('joined_at', { ascending: true }),
    supabaseAdmin.from('users').select('display_name, withdrawn_at').eq('id', mine.supporter_user_id).maybeSingle(),
  ])
  const active = (memberships ?? []).map((m) => ({ userId: m.user_id as string, displayName: (m.users as unknown as { display_name?: string } | null)?.display_name ?? '—' }))
  const canChange = role !== null && canChangeCaseMember({ userId, role }, mine.supporter_user_id)
  return {
    userId: mine.supporter_user_id,
    displayName: (current?.display_name as string | undefined) ?? '—',
    // 退会した人(名前は画面の言語で「退会した人」と出す)
    withdrawn: Boolean(current?.withdrawn_at),
    isMe: mine.supporter_user_id === userId,
    // 団体を抜けた人が受け持ったままなら、替えるよう出す
    active: active.some((m) => m.userId === mine.supporter_user_id),
    canChange,
    candidates: canChange ? active.filter((m) => m.userId !== mine.supporter_user_id).map((m) => ({ ...m, isMe: m.userId === userId })) : [],
  }
}

// 招いた団体の名前(招かれて、まだ答えていないあいだだけ)。招いたのが個人の支え手なら、本名は返さない:
// 本名を見せるのは、相談する側と、選ばれて一緒に支援する人だけ(登録の画面の案内。招かれただけの団体は、まだどちらでもない)
async function inviterName(mine: OfferRow | null): Promise<string | null> {
  if (mine?.status !== 'INVITED' || !mine.invited_by_offer_id) return null
  const { data: offer } = await supabaseAdmin.from('offers').select('supporter_organization_id').eq('id', mine.invited_by_offer_id).maybeSingle()
  if (!offer?.supporter_organization_id) return null
  const { data: org } = await supabaseAdmin.from('organizations').select('name').eq('id', offer.supporter_organization_id).maybeSingle()
  return (org?.name as string | undefined) ?? null
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const auth = await requireFace(request, new URL(request.url).searchParams.get('face'))
  if ('response' in auth) return auth.response
  try {
    const loaded = await loadSupportCase(auth.rf, id)
    if (!loaded) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // 2段階認証がまだの相談と、相談者が退会した相談(#224)は、中身の入った行が返ってこない。退会したことか、鍵のかかったことだけを返す
    if (!loaded.caseRow) return NextResponse.json({ case: loaded.item, locked: loaded.item.locked })
    const c = loaded.caseRow
    const mine = loaded.mine
    // 書き足し(#193)は本文と同じく、本文を見られる人にだけ渡す(locked の相談には渡さない)
    // 経過(v2_49)は、選ばれた支え手にだけ渡す
    const [addenda, outcome, member, invitedByName] = await Promise.all([loadAddenda(c.id), mine?.status === 'ACCEPTED' ? loadOutcome(c.id) : null, caseMember(auth.rf, auth.userId, mine), inviterName(mine)])
    return NextResponse.json({
      case: {
        ...loaded.item,
        description: c.description_free,
        addenda,
        outcome,
        since: c.intake_qna?.since ?? null,
        wish: c.intake_qna?.wish ?? null,
        supporterResolvedAt: c.supporter_resolved_at,
        createdAt: c.created_at,
      },
      myOffer: mine ? { id: mine.id, status: mine.status, message: mine.message, acceptedOrder: mine.accepted_order, invited: Boolean(mine.invited_by_offer_id), invitedByName } : null,
      isLead: mine?.status === 'ACCEPTED' && mine.accepted_order === 1,
      // 前の主担当から引き継いだ日(はじめから主担当なら null)
      leadSince: mine ? leadHandedAt(mine) : null,
      member,
      locked: false,
    })
  } catch (e) {
    console.error('[api/support/cases/:id]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
