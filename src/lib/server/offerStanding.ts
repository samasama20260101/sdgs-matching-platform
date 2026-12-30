import 'server-only'

// 申し出ている団体と個人の支え手が、いまも支えられるか(#212)。団体の決まりは src/lib/domain/coordinator.ts の supportStanding。
// 待っている申し出を相談者に出す・選ばせる・数えるときは、必ずここの choosableOffers(withoutUnchoosable・waitingOfferCounts)を通す
import { supabaseAdmin } from '@/lib/supabase/server'
import { supportStanding, type SupportStanding } from '@/lib/domain/coordinator'
import { offererMayOpen, type CaseForVisibility } from '@/lib/domain/visibility'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { loadContractPeriods } from '@/lib/server/coordinatorContracts'
import { byIds } from '@/lib/server/readAll'

// PostgREST が 1 回に返す行の上限と、1 回の条件に並べる id の数
const DB_PAGE = 1000
const ID_CHUNK = 200

// 渡した団体のうち、いま新しく支え始められる団体(停止中・契約の切れた団体・閉じた団体は入らない)
export const organizationsAbleToSupport = (organizationIds: readonly string[]) => organizationsWhere(organizationIds, (s) => s.canSupport)

// 引き継ぎ前の代理の相談の知らせを受け取れる団体: 上の団体と、契約が終わった団体(その相談だけは続けて開ける。visibility.ts の proxyCaseAccess)
export const organizationsHoldingProxies = (organizationIds: readonly string[]) => organizationsWhere(organizationIds, (s) => s.canSupport || s.keepsOngoing)

async function organizationsWhere(organizationIds: readonly string[], allowed: (s: SupportStanding) => boolean): Promise<Set<string>> {
  if (organizationIds.length === 0) return new Set()
  const [{ data, error }, contracts] = await Promise.all([
    supabaseAdmin.from('organizations').select('id, vetting_status').in('id', [...organizationIds]).eq('status', 'ACTIVE'),
    loadContractPeriods(organizationIds),
  ])
  if (error) throw error
  const today = todayInTokyo()
  return new Set((data ?? []).filter((o) => allowed(supportStanding(o.vetting_status as string, contracts.get(o.id as string) ?? [], today))).map((o) => o.id as string))
}

// 渡した人のうち、いま個人の支え手として支え始められる人(運営が止めた人・退会した人・支え手の登録を止めた人・18歳未満の人は入らない)
async function individualsAbleToSupport(userIds: readonly string[]): Promise<Set<string>> {
  const [users, profiles] = await Promise.all([
    byIds<{ id: string; role: string; is_suspended: boolean | null; withdrawn_at: string | null; age_years: number | null; age_base_date: string | null }>(userIds, (ids) => supabaseAdmin.from('users').select('id, role, is_suspended, withdrawn_at, age_years, age_base_date').in('id', ids)),
    byIds<{ user_id: string }>(userIds, (ids) => supabaseAdmin.from('supporter_profiles').select('user_id').in('user_id', ids).eq('status', 'ACTIVE')),
  ])
  const registered = new Set(profiles.map((p) => p.user_id))
  const today = todayInTokyo()
  return new Set(users.filter((u) => u.role === 'PERSON' && !u.is_suspended && !u.withdrawn_at && registered.has(u.id) && canSupportAtAge(currentAge(u.age_years, u.age_base_date, today))).map((u) => u.id))
}

export type OfferedBy = { case_id: string; supporter_kind: string; supporter_user_id: string; supporter_organization_id: string | null }

const VISIBILITY_COLUMNS = 'id, status, visibility, subject_type, subject_organization_id, owner_user_id, assignee_user_id, is_sensitive, is_minor, consultee_withdrawn_at'

// まだ選ばれていない申し出のうち、相談者が選べるもの: 支え手がいまも支えられて、その相談をいまも開ける。選べないものは、相談者の画面にも出さない(行は残るので、また支えられるようになれば出る)
export async function choosableOffers<T extends OfferedBy>(waiting: readonly T[]): Promise<T[]> {
  const individual = (o: T) => o.supporter_kind === 'INDIVIDUAL'
  const organizationIds = [...new Set(waiting.flatMap((o) => (!individual(o) && o.supporter_organization_id ? [o.supporter_organization_id] : [])))]
  const chunks = Array.from({ length: Math.ceil(organizationIds.length / ID_CHUNK) }, (_, i) => organizationIds.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK))
  const [people, cases, ...organizations] = await Promise.all([
    individualsAbleToSupport(waiting.filter(individual).map((o) => o.supporter_user_id)),
    byIds<CaseForVisibility & { id: string }>(waiting.map((o) => o.case_id), (ids) => supabaseAdmin.from('cases').select(VISIBILITY_COLUMNS).in('id', ids)),
    ...chunks.map(organizationsAbleToSupport),
  ])
  const caseById = new Map(cases.map((c) => [c.id, c]))
  const mayOpen = (o: T) => {
    const c = caseById.get(o.case_id)
    return c !== undefined && offererMayOpen(c, o)
  }
  return waiting.filter((o) => mayOpen(o) && (individual(o) ? people.has(o.supporter_user_id) : organizations.some((able) => able.has(o.supporter_organization_id as string))))
}

// 相談に付いた申し出から、相談者が選べない待ち(PENDING)を除く。申し出があるかを数えるときと、相談者に見せるときは、これを通す
// (通さないと、相談者には申し出が見えないのに「申し出あり」と数えられ、コーディネーターと運営に回らない)
export async function withoutUnchoosable<T extends OfferedBy & { status: string }>(offers: readonly T[]): Promise<T[]> {
  const choosable = new Set(await choosableOffers(offers.filter((o) => o.status === 'PENDING')))
  return offers.filter((o) => o.status !== 'PENDING' || choosable.has(o))
}

// 相談ごとの、返事を待っている申し出の数(相談する側の一覧)。団体がまだ受けていない招待(INVITED)は、相談者には見えないので数えない(詳細の consulteeView.ts と同じ)。
// 終わった相談の詳細には申し出を出さないので、数えるのは受付中と支援中だけ
export async function waitingOfferCounts(cases: readonly { id: string; status: string }[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  const caseIds = cases.filter((c) => c.status === 'OPEN' || c.status === 'MATCHED').map((c) => c.id)
  if (caseIds.length === 0) return counts
  const { data, error } = await supabaseAdmin.from('offers').select('case_id, supporter_kind, supporter_user_id, supporter_organization_id').in('case_id', caseIds).eq('status', 'PENDING')
  if (error) throw error
  for (const o of await choosableOffers((data ?? []) as OfferedBy[])) counts.set(o.case_id, (counts.get(o.case_id) ?? 0) + 1)
  return counts
}

// いま支えられない団体(止めた・閉じた・契約が終わった)の、まだ選ばれていない申し出を取り下げる。相談は「申し出待ち」に戻り、ほかの支え手につながる。
// 支援中の申し出(ACCEPTED)には触らない。organizationIds がなければ、待っている申し出のあるすべての団体を見る(毎日の処理)。
// 返すのは、取り下げた数と、申し出のあった相談(呼ぶ側が escalateUnmatchedCases で知らせ直す)
export async function withdrawOffersOfUnableOrganizations(organizationIds?: readonly string[]): Promise<{ withdrawn: number; caseIds: string[] }> {
  const waiting = organizationIds ? [...organizationIds] : await organizationsWithWaitingOffers()
  let withdrawn = 0
  const caseIds = new Set<string>()
  for (let i = 0; i < waiting.length; i += ID_CHUNK) {
    const chunk = waiting.slice(i, i + ID_CHUNK)
    const able = await organizationsAbleToSupport(chunk)
    const targets = chunk.filter((id) => !able.has(id))
    if (targets.length === 0) continue
    const { data, error } = await supabaseAdmin.rpc('withdraw_waiting_offers', { p_organization_ids: targets })
    if (error) throw error
    const result = data as { withdrawn: number; case_ids: string[] }
    withdrawn += result.withdrawn
    for (const id of result.case_ids) caseIds.add(id)
  }
  return { withdrawn, caseIds: [...caseIds] }
}

async function organizationsWithWaitingOffers(): Promise<string[]> {
  const found = new Set<string>()
  for (let from = 0; ; from += DB_PAGE) {
    const { data, error } = await supabaseAdmin
      .from('offers')
      .select('supporter_organization_id')
      .eq('supporter_kind', 'ORGANIZATION')
      .in('status', ['PENDING', 'INVITED'])
      .order('id', { ascending: true })
      .range(from, from + DB_PAGE - 1)
    if (error) throw error
    for (const o of data ?? []) found.add(o.supporter_organization_id as string)
    if ((data ?? []).length < DB_PAGE) return [...found]
  }
}
