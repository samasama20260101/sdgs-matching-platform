// 運営｜コーディネーターの契約(#212)。確認待ち・契約中・終わった契約と、未登録の団体への連絡の頼まれごとの一覧
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { contractEndsOn, coordinatorKind, endedBeforeStart, isContractActive, isContractOver, PROXY_LEFTOVER_DAYS } from '@/lib/domain/coordinator'
import { addDays } from '@/lib/domain/recruitment'
import { loadTeams } from '@/lib/server/coordinator'
import { loadOngoing } from '@/lib/server/contractEnd'
import { loadContracts } from '@/lib/server/coordinatorSettings'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  try {
    const today = todayInTokyo()
    const [{ data: contractOrgs, error }, { data: plans, error: pError }, { data: recruits, error: rError }] = await Promise.all([
      supabaseAdmin.from('coordinator_contracts').select('id, organization_id, plan, status, starts_on, ends_on, created_at, requested_by_user_id, end_reason, closed_at, terms_version, terms_agreed_at').neq('status', 'DECLINED').order('created_at', { ascending: false }).limit(1000),
      supabaseAdmin.from('coordinator_plans').select('plan, fee_yen, months'),
      supabaseAdmin.from('coordinator_recruits').select('id, created_at, handled_at, status, case_id, directory_entry_id, coordinator_organization_id').order('created_at', { ascending: false }).limit(200),
    ])
    if (error ?? pError ?? rError) throw error ?? pError ?? rError
    const orgIds = [...new Set((contractOrgs ?? []).map((c) => c.organization_id as string))]
    // 契約の行のうち、団体の画面には返さない分(終えた理由・同意した約款・申し込んだ人)
    const rowOf = new Map((contractOrgs ?? []).map((c) => [c.id as string, c]))
    const orgEndsOn = (id: string) => (contractOrgs ?? []).flatMap((c) => (c.organization_id === id && c.ends_on && !endedBeforeStart({ status: c.status as string, startsOn: c.starts_on as string | null, endsOn: c.ends_on as string, closedOn: c.closed_at ? todayInTokyo(new Date(c.closed_at as string)) : null }) ? [c.ends_on as string] : [])).sort().at(-1) ?? null
    // 同じ人が別の団体の名前で、お試しをもう一度申し込んでいないか。申し込みを断るかは、運営が決める
    const hasOtherTrial = (c: { organization_id: unknown; requested_by_user_id: unknown }) => c.requested_by_user_id !== null
      && (contractOrgs ?? []).some((o) => o.plan === 'TRIAL' && o.requested_by_user_id === c.requested_by_user_id && o.organization_id !== c.organization_id)
    const [{ data: orgs, error: oError }, contracts, teams, { data: cases, error: cError }, { data: entries, error: eError }, ongoing] = await Promise.all([
      orgIds.length > 0 ? supabaseAdmin.from('organizations').select('id, display_id, name, org_type, vetting_status').in('id', orgIds).neq('status', 'ARCHIVED') : Promise.resolve({ data: [], error: null }),
      loadContracts(orgIds),
      loadTeams(orgIds),
      (recruits ?? []).length > 0 ? supabaseAdmin.from('cases').select('id, display_id').in('id', (recruits ?? []).map((r) => r.case_id as string)) : Promise.resolve({ data: [], error: null }),
      (recruits ?? []).length > 0 ? supabaseAdmin.from('directory_entries').select('id, name, phone, website_url').in('id', (recruits ?? []).map((r) => r.directory_entry_id as string)) : Promise.resolve({ data: [], error: null }),
      loadOngoing(orgIds),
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
          const row = rowOf.get(c.id)
          const left = ongoing.get(o.id as string)
          const lastEnd = orgEndsOn(o.id as string)
          const period = { status: c.status, startsOn: c.startsOn, endsOn: c.endsOn }
          return {
            ...c,
            requestedAt: (row?.created_at as string | undefined) ?? null,
            endReason: (row?.end_reason as string | null | undefined) ?? null,
            terms: row?.terms_version ? { version: row.terms_version as string, agreedAt: row.terms_agreed_at as string } : null,
            otherTrial: c.plan === 'TRIAL' && c.status === 'REQUESTED' && row !== undefined && hasOtherTrial(row),
            // 団体に残っている、支援中の相談の数と、引き継ぎ前の代理の相談。終える前と、終えたあとに確かめる
            ongoing: { supporting: left?.supporting.length ?? 0, proxies: left?.proxies ?? [] },
            // 契約が終わって 90 日を過ぎても、引き継がれていない代理の相談が残っている
            leftover: lastEnd !== null && addDays(lastEnd, PROXY_LEFTOVER_DAYS) <= today && (left?.proxies.length ?? 0) > 0,
            state: c.status === 'REQUESTED' ? 'REQUESTED' : c.status === 'ENDED' || isContractOver(period, today) ? 'OVER' : isContractActive(period, today) ? 'ACTIVE' : 'UPCOMING',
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
