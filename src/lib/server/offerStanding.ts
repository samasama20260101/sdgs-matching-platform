import 'server-only'

// 申し出ている団体が、いまも支えられるか(#212)。使えるかどうかの決まりは src/lib/domain/coordinator.ts の supportStanding
import { supabaseAdmin } from '@/lib/supabase/server'
import { supportStanding } from '@/lib/domain/coordinator'
import { todayInTokyo } from '@/lib/domain/age'
import { loadContractPeriods } from '@/lib/server/coordinatorContracts'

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

// 契約が終わって支えられなくなった団体の、まだ選ばれていない申し出を取り下げる。相談は「申し出待ち」に戻り、ほかの支え手につながる。
// 支援中の申し出(ACCEPTED)には触らない(最後まで続けられる)
export async function withdrawOffersOfEndedContracts(organizationIds?: readonly string[]): Promise<number> {
  let query = supabaseAdmin.from('coordinator_contracts').select('organization_id').or(`status.eq.ENDED,and(status.eq.ACTIVE,ends_on.lt.${todayInTokyo()})`)
  if (organizationIds) query = query.in('organization_id', [...organizationIds])
  const { data, error } = await query
  if (error) throw error
  const ended = [...new Set((data ?? []).map((c) => c.organization_id as string))]
  const able = await organizationsAbleToSupport(ended)
  const targets = ended.filter((id) => !able.has(id))
  if (targets.length === 0) return 0
  const now = new Date().toISOString()
  const { data: withdrawn, error: wError } = await supabaseAdmin
    .from('offers')
    .update({ status: 'WITHDRAWN', withdrawn_at: now, updated_at: now })
    .eq('supporter_kind', 'ORGANIZATION')
    .in('supporter_organization_id', targets)
    .in('status', ['PENDING', 'INVITED'])
    .select('id')
  if (wError) throw wError
  return withdrawn?.length ?? 0
}
