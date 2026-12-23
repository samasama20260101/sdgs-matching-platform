// 運営｜コーディネーターの契約(#212)。確認待ち・契約中・終わった契約と、未登録の団体への連絡の頼まれごとの一覧
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { contractEndsOn, coordinatorKind, isContractActive, isContractOver } from '@/lib/domain/coordinator'
import { loadTeams } from '@/lib/server/coordinator'
import { loadContracts } from '@/lib/server/coordinatorSettings'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  try {
    const today = todayInTokyo()
    const [{ data: contractOrgs, error }, { data: plans, error: pError }, { data: recruits, error: rError }] = await Promise.all([
      supabaseAdmin.from('coordinator_contracts').select('id, organization_id, created_at').neq('status', 'DECLINED').order('created_at', { ascending: false }).limit(1000),
      supabaseAdmin.from('coordinator_plans').select('plan, fee_yen, months'),
      supabaseAdmin.from('coordinator_recruits').select('id, created_at, handled_at, status, case_id, directory_entry_id, coordinator_organization_id').order('created_at', { ascending: false }).limit(200),
    ])
    if (error ?? pError ?? rError) throw error ?? pError ?? rError
    const orgIds = [...new Set((contractOrgs ?? []).map((c) => c.organization_id as string))]
    const requestedAt = new Map((contractOrgs ?? []).map((c) => [c.id as string, c.created_at as string]))
    const [{ data: orgs, error: oError }, contracts, teams, { data: cases, error: cError }, { data: entries, error: eError }] = await Promise.all([
      orgIds.length > 0 ? supabaseAdmin.from('organizations').select('id, display_id, name, org_type, vetting_status').in('id', orgIds).neq('status', 'ARCHIVED') : Promise.resolve({ data: [], error: null }),
      loadContracts(orgIds),
      loadTeams(orgIds),
      (recruits ?? []).length > 0 ? supabaseAdmin.from('cases').select('id, display_id').in('id', (recruits ?? []).map((r) => r.case_id as string)) : Promise.resolve({ data: [], error: null }),
      (recruits ?? []).length > 0 ? supabaseAdmin.from('directory_entries').select('id, name, phone, website_url').in('id', (recruits ?? []).map((r) => r.directory_entry_id as string)) : Promise.resolve({ data: [], error: null }),
    ])
    if (oError ?? cError ?? eError) throw oError ?? cError ?? eError
    const codes = [...new Set([...teams.values()].flat().flatMap((t) => (t.municipalityCode ? [t.municipalityCode] : [])))]
    const regionCodes = [...new Set([...teams.values()].flat().flatMap((t) => [...t.regionCodes]))]
    const [{ data: cities }, { data: regions }] = await Promise.all([
      codes.length > 0 ? supabaseAdmin.from('municipalities').select('code, name').in('code', codes) : Promise.resolve({ data: [] as { code: string; name: string }[] }),
      regionCodes.length > 0 ? supabaseAdmin.from('regions').select('code, name_local').in('code', regionCodes) : Promise.resolve({ data: [] as { code: string; name_local: string }[] }),
    ])
    const cityName = new Map((cities ?? []).map((c) => [c.code as string, c.name as string]))
    const regionName = new Map((regions ?? []).map((r) => [r.code as string, r.name_local as string]))
    const months = new Map((plans ?? []).map((p) => [p.plan as string, p.months as number]))
    return NextResponse.json({
      today,
      plans: (plans ?? []).map((p) => ({ plan: p.plan, feeYen: p.fee_yen, months: p.months, endsOn: contractEndsOn(today, p.months as number) })),
      contracts: (orgs ?? []).flatMap((o) => {
        const whole = (teams.get(o.id as string) ?? []).find((t) => t.name === null)
        return (contracts.get(o.id as string) ?? []).map((c) => {
          const period = { status: c.status, startsOn: c.startsOn, endsOn: c.endsOn }
          return {
            ...c,
            requestedAt: requestedAt.get(c.id) ?? null,
            state: c.status === 'REQUESTED' ? 'REQUESTED' : isContractOver(period, today) ? 'OVER' : isContractActive(period, today) ? 'ACTIVE' : 'UPCOMING',
            // 更新したときの期間の初期値(終わりの次の日から)
            renewal: c.endsOn ? { startsOn: nextDay(c.endsOn), endsOn: contractEndsOn(nextDay(c.endsOn), months.get('ANNUAL') ?? 12) } : null,
            organization: { id: o.id, displayId: o.display_id, name: o.name, orgType: coordinatorKind(o.org_type) ?? 'INTERMEDIARY', suspended: o.vetting_status === 'SUSPENDED' },
            assignment: whole ? {
              municipality: whole.municipalityCode ? cityName.get(whole.municipalityCode) ?? whole.municipalityCode : null,
              nationwide: whole.nationwide,
              regions: whole.regionCodes.map((r) => regionName.get(r) ?? r),
              issueAreas: whole.issueAreas,
            } : null,
          }
        })
      }),
      recruits: (recruits ?? []).flatMap((r) => {
        const entry = (entries ?? []).find((e) => e.id === r.directory_entry_id)
        if (!entry) return []
        return [{
          id: r.id, status: r.status, createdAt: r.created_at, handledAt: r.handled_at, caseId: r.case_id,
          caseDisplayId: (cases ?? []).find((c) => c.id === r.case_id)?.display_id ?? null,
          entry: { name: entry.name, phone: entry.phone, website: entry.website_url },
          coordinatorName: (orgs ?? []).find((o) => o.id === r.coordinator_organization_id)?.name ?? null,
        }]
      }),
    })
  } catch (e) {
    console.error('[api/admin/coordinators]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

function nextDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}
