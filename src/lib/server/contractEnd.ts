import 'server-only'

// 契約を終えるときに運営が確かめる、団体に残っている相談(支援中の相談と、引き継ぎ前の代理の相談)と、違反で解除したときの相談者への知らせ。
// 読むのは番号と状態だけで、題・本文は読まない
import { supabaseAdmin } from '@/lib/supabase/server'
import { isUnhandedProxy } from '@/lib/domain/organizationContact'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { mapInBatches } from '@/lib/concurrency'
import { notifyConsultees } from './organizationContact'
import { allRows, byIds } from './readAll'
import { postSystemMessage } from './systemMessages'

type CaseRow = { id: string; display_id: string; status: string; owner_user_id: string | null; subject_organization_id: string | null; proxy_organization_id: string | null; consultee_withdrawn_at: string | null }
const COLUMNS = 'id, display_id, status, owner_user_id, subject_organization_id, proxy_organization_id, consultee_withdrawn_at'
const TELL_CONCURRENCY = 5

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

// 違反で解除した団体が支援していた相談の相談者に、支援を続けられなくなったことを知らせる(やりとりの 1 行と、メール)。理由は書かない。
// その団体自身が相談する側の相談(引き継ぎ前の代理の相談など)は、知らせても読める人がいないので除く
export async function tellConsulteesOfStopped(organization: { id: string; name: string }, actorUserId: string): Promise<void> {
  const supporting = (await loadOngoing([organization.id])).get(organization.id)?.supporting ?? []
  const own = new Set((await byIds<CaseRow>(supporting.map((c) => c.id), (ids) => supabaseAdmin.from('cases').select(COLUMNS).in('id', ids)))
    .filter((c) => c.subject_organization_id === organization.id || (isUnhandedProxy(c) && c.proxy_organization_id === organization.id)).map((c) => c.id))
  await mapInBatches(supporting.filter((c) => !own.has(c.id)), TELL_CONCURRENCY, async (c) => {
    await postSystemMessage(c.id, actorUserId, 'supporterStopped', { name: organization.name })
    await notifyConsultees(c.id, 'SUPPORTER_STOPPED').catch((e: unknown) => console.error('[contractEnd] notify', e))
  })
}
