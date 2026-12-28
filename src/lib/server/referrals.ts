import 'server-only'

// 相談者が「運営から伝えてもらう」を選んだ分。まだ団体に伝えていないもの(運営の一覧と件数)と、伝えたことの知らせ。相談の題と本文は読まない
import { supabaseAdmin } from '@/lib/supabase/server'
import { mayTell } from '@/lib/domain/tellReferral'
import { notifyConsultees } from '@/lib/server/organizationContact'
import { allRows, byIds } from '@/lib/server/readAll'

export type WaitingReferral = { id: string; caseId: string; displayId: string; entryId: string; consentedAt: string }

// 頼まれた順(古いものが先)
export async function waitingReferrals(): Promise<WaitingReferral[]> {
  const rows = await allRows<{ id: string; case_id: string; directory_entry_id: string; consented_at: string }>((from, to) =>
    supabaseAdmin.from('case_referrals').select('id, case_id, directory_entry_id, consented_at').eq('status', 'CONSENTED').order('consented_at', { ascending: true }).order('id', { ascending: true }).range(from, to))
  const cases = await byIds<{ id: string; display_id: string; status: string; consultee_withdrawn_at: string | null }>(rows.map((r) => r.case_id), (ids) =>
    supabaseAdmin.from('cases').select('id, display_id, status, consultee_withdrawn_at').in('id', ids))
  const displayId = new Map(cases.filter(mayTell).map((c) => [c.id, c.display_id]))
  return rows.flatMap((r) => {
    const shown = displayId.get(r.case_id)
    return shown === undefined ? [] : [{ id: r.id, caseId: r.case_id, displayId: shown, entryId: r.directory_entry_id, consentedAt: r.consented_at }]
  })
}

// 運営が団体に伝えたと記録したことを、相談者に 1 度だけ知らせる(プライバシーポリシー 第2条6項)。運営の操作の応答のあと(after)で呼ぶ。
// 知らせた印を先に付けるので、途中で止まった分は届かない。印は記録を取り消しても残り、付け直しても 2 通目は送らない(migrations/v2_48)
export async function notifyReferralTold(referralId: string): Promise<void> {
  const { data: referral, error } = await supabaseAdmin.from('case_referrals').select('case_id').eq('id', referralId).single()
  if (error) throw error
  const { data: c, error: caseError } = await supabaseAdmin.from('cases').select('status, consultee_withdrawn_at').eq('id', referral.case_id).single()
  if (caseError) throw caseError
  if (!mayTell(c)) return
  const { data: marked, error: markError } = await supabaseAdmin
    .from('case_referrals')
    .update({ told_notified_at: new Date().toISOString() })
    .eq('id', referralId)
    .eq('status', 'CONTACTED')
    .is('told_notified_at', null)
    .select('id')
    .maybeSingle()
  if (markError) throw markError
  if (marked) await notifyConsultees(referral.case_id as string, 'REFERRAL_TOLD')
}
