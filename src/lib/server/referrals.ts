import 'server-only'

// 相談者が「運営から伝えてもらう」を選び、まだ団体に伝えていない分(運営の一覧と件数)。相談の題と本文は読まない
import { supabaseAdmin } from '@/lib/supabase/server'
import { mayTell } from '@/lib/domain/tellReferral'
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
