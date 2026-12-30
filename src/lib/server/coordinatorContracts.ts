import 'server-only'

// 団体のコーディネーターの契約を読む(#212)。使えるかどうかの決まりは src/lib/domain/coordinator.ts
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import type { ContractPeriod } from '@/lib/domain/coordinator'
import type { CoordinatorTerms } from '@/lib/coordinatorApplications'

export async function loadContractPeriods(organizationIds: readonly string[]): Promise<Map<string, ContractPeriod[]>> {
  const map = new Map<string, ContractPeriod[]>()
  if (organizationIds.length === 0) return map
  const { data, error } = await supabaseAdmin
    .from('coordinator_contracts')
    .select('organization_id, status, starts_on, ends_on, end_reason, closed_at')
    .in('organization_id', [...organizationIds])
    .in('status', ['REQUESTED', 'ACTIVE', 'ENDED'])
  if (error) throw error
  for (const r of data ?? []) {
    const id = r.organization_id as string
    map.set(id, [...(map.get(id) ?? []), { status: r.status as string, startsOn: r.starts_on as string | null, endsOn: r.ends_on as string | null, endReason: r.end_reason as string | null, closedOn: r.closed_at ? todayInTokyo(new Date(r.closed_at as string)) : null }])
  }
  return map
}

// 契約の行を DB が断った理由。お試しの決まり(migrations/v2_51)と、期間・申し込みの重なり(v2_26)を、制約の名前で分ける。ほかの誤りは null
export function contractConflict(error: { code?: string; message?: string }): 'TRIAL_USED' | 'TRIAL_TOO_LONG' | 'OVERLAP' | null {
  if (error.code === '23505') return error.message?.includes('idx_coordinator_contracts_one_trial') ? 'TRIAL_USED' : 'OVERLAP'
  return error.code === '23514' && error.message?.includes('coordinator_contracts_trial_length') ? 'TRIAL_TOO_LONG' : null
}

// 契約の行に残す、約款への同意(だれが同意したかは requested_by_user_id)
export const agreedTerms = (terms: CoordinatorTerms) => ({ terms_version: terms.version, terms_url: terms.url, terms_agreed_at: new Date().toISOString() })
