import 'server-only'

// 団体のコーディネーターの契約を読む(#212)。使えるかどうかの決まりは src/lib/domain/coordinator.ts
import { supabaseAdmin } from '@/lib/supabase/server'
import type { ContractPeriod } from '@/lib/domain/coordinator'

export async function loadContractPeriods(organizationIds: readonly string[]): Promise<Map<string, ContractPeriod[]>> {
  const map = new Map<string, ContractPeriod[]>()
  if (organizationIds.length === 0) return map
  const { data, error } = await supabaseAdmin
    .from('coordinator_contracts')
    .select('organization_id, status, starts_on, ends_on')
    .in('organization_id', [...organizationIds])
    .in('status', ['REQUESTED', 'ACTIVE', 'ENDED'])
  if (error) throw error
  for (const r of data ?? []) {
    const id = r.organization_id as string
    map.set(id, [...(map.get(id) ?? []), { status: r.status as string, startsOn: r.starts_on as string | null, endsOn: r.ends_on as string | null }])
  }
  return map
}
