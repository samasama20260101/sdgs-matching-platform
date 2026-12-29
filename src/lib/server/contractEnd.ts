import 'server-only'

// 契約を終えるときに運営が確かめる、団体に残っている相談(支援中の相談と、引き継ぎ前の代理の相談)と、違反で解除したときの相談者への知らせ。
// 読むのは番号と状態だけで、題・本文は読まない
import { supabaseAdmin } from '@/lib/supabase/server'
import { isUnhandedProxy } from '@/lib/domain/organizationContact'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { mapInBatches } from '@/lib/concurrency'
import { notifyOps } from './opsNotify'
import { notifyConsultees } from './organizationContact'
import { allRows, byIds } from './readAll'
import { pushesLast } from './webPush'

type CaseRow = { id: string; display_id: string; status: string; owner_user_id: string | null; subject_organization_id: string | null; proxy_organization_id: string | null; consultee_withdrawn_at: string | null }
const COLUMNS = 'id, display_id, status, owner_user_id, subject_organization_id, proxy_organization_id, consultee_withdrawn_at'
const TELL_CONCURRENCY = 5
type StoppedCase = { id: string; display_id: string }

// supporting: 選ばれて支援中の相談 / proxies: 代理で登録し、本人がまだ引き継いでいない、終わっていない相談
export type Ongoing = { supporting: { id: string; displayId: string }[]; proxies: { id: string; displayId: string }[] }

export async function loadOngoing(organizationIds: readonly string[]): Promise<Map<string, Ongoing>> {
  const [accepted, proxies] = await Promise.all([
    byIds<{ case_id: string; supporter_organization_id: string }>(organizationIds, (ids) => allRows<{ case_id: string; supporter_organization_id: string }>((from, to) => supabaseAdmin.from('offers').select('case_id, supporter_organization_id').in('supporter_organization_id', ids).eq('status', 'ACCEPTED').order('id', { ascending: true }).range(from, to)).then((data) => ({ data, error: null }))),
    byIds<CaseRow>(organizationIds, (ids) => allRows<CaseRow>((from, to) => supabaseAdmin.from('cases').select(COLUMNS).in('proxy_organization_id', ids).is('owner_user_id', null).in('status', ['OPEN', 'MATCHED']).order('id', { ascending: true }).range(from, to)).then((data) => ({ data, error: null }))),
  ])
  const cases = new Map((await byIds<CaseRow>(accepted.map((o) => o.case_id), (ids) => supabaseAdmin.from('cases').select(COLUMNS).in('id', ids).eq('status', 'MATCHED'))).map((c) => [c.id, c]))
  const view = (c: CaseRow) => ({ id: c.id, displayId: c.display_id })
  return new Map(organizationIds.map((id) => [id, {
    supporting: accepted.flatMap((o) => { const c = cases.get(o.case_id); return o.supporter_organization_id === id && c && !consulteeWithdrew(c) ? [view(c)] : [] }),
    proxies: proxies.filter((c) => c.proxy_organization_id === id && isUnhandedProxy(c) && !consulteeWithdrew(c)).map(view),
  }]))
}

// 違反で解除した団体の支援が終わった相談の相談者に、メールで知らせる。やりとりの知らせは、支援を終えるのと一緒に DB が書いている(migrations/v2_51)。
// stopped は end_coordinator_contract が返した相談。その団体自身が相談する側の相談(引き継ぎ前の代理の相談など)は、送っても読める人がいないので除く。
// 送れなかった相談は、番号を運営に知らせる
// スマホへの通知は、全部のメールと運営への知らせのあと
export const mailConsulteesOfStopped = (organizationId: string, stopped: readonly StoppedCase[]): Promise<void> => pushesLast(() => mailStopped(organizationId, stopped))

async function mailStopped(organizationId: string, stopped: readonly StoppedCase[]): Promise<void> {
  const failed = new Set<string>()
  try {
    const own = new Set((await byIds<CaseRow>(stopped.map((c) => c.id), (ids) => supabaseAdmin.from('cases').select(COLUMNS).in('id', ids)))
      .filter((c) => c.subject_organization_id === organizationId || (isUnhandedProxy(c) && c.proxy_organization_id === organizationId)).map((c) => c.id))
    await mapInBatches(stopped.filter((c) => !own.has(c.id)), TELL_CONCURRENCY, async (c) => {
      await notifyConsultees(c.id, 'SUPPORTER_STOPPED', () => { failed.add(c.id) }).catch((e: unknown) => {
        console.error('[contractEnd] notify', e)
        failed.add(c.id)
      })
    })
  } catch (e) {
    console.error('[contractEnd] cases', e)
    for (const c of stopped) failed.add(c.id)
  }
  const cases = stopped.filter((c) => failed.has(c.id)).map((c) => ({ displayId: c.display_id, caseId: c.id }))
  if (cases.length > 0) await notifyOps({ kind: 'STOP_MAIL_FAILED', cases })
}
