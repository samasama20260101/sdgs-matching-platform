import 'server-only'

// 申し出ている団体が、いまも支えられるか(#212)。使えるかどうかの決まりは src/lib/domain/coordinator.ts の supportStanding
import { supabaseAdmin } from '@/lib/supabase/server'
import { supportStanding } from '@/lib/domain/coordinator'
import { todayInTokyo } from '@/lib/domain/age'
import { loadContractPeriods } from '@/lib/server/coordinatorContracts'

// PostgREST が 1 回に返す行の上限と、1 回の条件に並べる id の数
const DB_PAGE = 1000
const ID_CHUNK = 200

// 渡した団体のうち、いま新しく支え始められる団体(停止中・契約の切れた団体・閉じた団体は入らない)
export async function organizationsAbleToSupport(organizationIds: readonly string[]): Promise<Set<string>> {
  if (organizationIds.length === 0) return new Set()
  const [{ data, error }, contracts] = await Promise.all([
    supabaseAdmin.from('organizations').select('id, vetting_status').in('id', [...organizationIds]).eq('status', 'ACTIVE'),
    loadContractPeriods(organizationIds),
  ])
  if (error) throw error
  const today = todayInTokyo()
  return new Set((data ?? []).filter((o) => supportStanding(o.vetting_status as string, contracts.get(o.id as string) ?? [], today).canSupport).map((o) => o.id as string))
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
