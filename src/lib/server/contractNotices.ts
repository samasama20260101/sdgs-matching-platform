import 'server-only'

// 契約の終わりが近いことを、契約の窓口のメールに 1 通だけ送る(約款の案 第13条。終了日の 90 日前から)。毎日 JST 8:00 に動く。
//   - 送るのは、使っている契約(お試しと本契約)で、あとに続く契約も、確認を待つ申し込みもない団体。止めた・閉じた団体には送らない
//   - 先に印(end_notice_sent_at)を付けてから送り、送っていないと分かる失敗のときだけ印を戻す(2 通届くより、届かないほうを選ぶ)。
//     終了日を変えたら、運営の API が印を消す
//   - 本番のほかでは、試しの宛先にだけ送る(mayReceiveBulkMail)。送らない宛先には印も付けない
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { END_NOTICE_DAYS } from '@/lib/domain/coordinator'
import { addDays } from '@/lib/domain/recruitment'
import { buildContractEndEmail } from './noticeEmail'
import { mayReceiveBulkMail, openMailer } from './notifyUser'
import { allRows, byIds } from './readAll'

type Contract = { id: string; organization_id: string; status: string; starts_on: string | null; ends_on: string | null; contact_email: string }

export async function sendContractEndNotices(today = todayInTokyo()): Promise<number> {
  const mailer = await openMailer()
  if (!mailer) return 0
  const due = await allRows<Contract & { ends_on: string }>((from, to) => supabaseAdmin
    .from('coordinator_contracts').select('id, organization_id, status, starts_on, ends_on, contact_email')
    .eq('status', 'ACTIVE').lte('starts_on', today).gt('ends_on', today).lte('ends_on', addDays(today, END_NOTICE_DAYS)).is('end_notice_sent_at', null)
    .order('id', { ascending: true }).range(from, to))
  const orgIds = due.map((c) => c.organization_id)
  const [orgs, others] = await Promise.all([
    byIds<{ id: string; name: string; vetting_status: string }>(orgIds, (ids) => supabaseAdmin.from('organizations').select('id, name, vetting_status').in('id', ids).eq('status', 'ACTIVE')),
    byIds<Contract>(orgIds, (ids) => supabaseAdmin.from('coordinator_contracts').select('id, organization_id, status, starts_on, ends_on, contact_email').in('organization_id', ids).in('status', ['ACTIVE', 'REQUESTED'])),
  ])
  let sent = 0
  for (const c of due) {
    const org = orgs.find((o) => o.id === c.organization_id && o.vetting_status !== 'SUSPENDED')
    const continues = others.some((o) => o.organization_id === c.organization_id && o.id !== c.id && (o.status === 'REQUESTED' || (o.ends_on !== null && o.ends_on > c.ends_on)))
    if (!org || continues || !mayReceiveBulkMail(c.contact_email)) continue
    const stamp = new Date().toISOString()
    // 読んだあとに終えた・期間を変えた契約には付けない
    const { data: marked, error } = await supabaseAdmin.from('coordinator_contracts').update({ end_notice_sent_at: stamp })
      .eq('id', c.id).eq('status', 'ACTIVE').eq('ends_on', c.ends_on).is('end_notice_sent_at', null).select('id').maybeSingle()
    if (error) throw error
    if (!marked) continue
    const result = await mailer.deliver(c.contact_email, buildContractEndEmail({ id: org.id, name: org.name, endsOn: c.ends_on }, mailer.origin))
    if (result === 'SENT') sent += 1
    if (result === 'RETRY') {
      const { error: undoError } = await supabaseAdmin.from('coordinator_contracts').update({ end_notice_sent_at: null }).eq('id', c.id)
      if (undoError) console.error('[contractNotices] undo:', undoError.code)
    }
  }
  return sent
}
