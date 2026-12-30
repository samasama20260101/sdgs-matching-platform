import 'server-only'

// コーディネーターの設定(#212): チームと担当・メンバー・朝のメール・契約と請求
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { isContractActive, type AssignmentInput } from '@/lib/domain/coordinator'
import { coordinatorTerms } from '@/lib/coordinatorApplications'
import { loadTeams, type CoordinatorContext } from './coordinator'

export const TEAM_MAX = 30

export type ContractView = {
  id: string; plan: string; status: string; startsOn: string | null; endsOn: string | null
  contact: { department: string; name: string; email: string }
  invoices: { id: string; amountYen: number; billedOn: string; dueOn: string; paidOn: string | null }[]
}

type ContractRow = { id: string; organization_id: string; plan: string; status: string; starts_on: string | null; ends_on: string | null; contact_department: string; contact_name: string; contact_email: string }

export async function loadContracts(organizationIds: readonly string[]): Promise<Map<string, ContractView[]>> {
  const map = new Map<string, ContractView[]>()
  if (organizationIds.length === 0) return map
  const { data, error } = await supabaseAdmin.from('coordinator_contracts')
    .select('id, organization_id, plan, status, starts_on, ends_on, contact_department, contact_name, contact_email')
    .in('organization_id', [...organizationIds]).neq('status', 'DECLINED').order('created_at', { ascending: false })
  if (error) throw error
  const rows = (data ?? []) as ContractRow[]
  const { data: invoices, error: iError } = rows.length > 0
    ? await supabaseAdmin.from('coordinator_invoices').select('id, contract_id, amount_yen, billed_on, due_on, paid_on').in('contract_id', rows.map((r) => r.id)).order('billed_on', { ascending: false })
    : { data: [], error: null }
  if (iError) throw iError
  for (const r of rows) {
    map.set(r.organization_id, [...(map.get(r.organization_id) ?? []), {
      id: r.id, plan: r.plan, status: r.status, startsOn: r.starts_on, endsOn: r.ends_on,
      contact: { department: r.contact_department, name: r.contact_name, email: r.contact_email },
      invoices: (invoices ?? []).filter((i) => i.contract_id === r.id).map((i) => ({ id: i.id as string, amountYen: i.amount_yen as number, billedOn: i.billed_on as string, dueOn: i.due_on as string, paidOn: i.paid_on as string | null })),
    }])
  }
  return map
}

export async function loadSettings(ctx: CoordinatorContext) {
  const today = todayInTokyo()
  const [teams, contracts, { data: members, error }, { data: plans, error: pError }] = await Promise.all([
    loadTeams([ctx.organizationId]),
    loadContracts([ctx.organizationId]),
    supabaseAdmin.from('organization_memberships').select('id, role, user_id, coordinator_mail_enabled, users!organization_memberships_user_id_fkey(display_name)').eq('organization_id', ctx.organizationId).eq('status', 'ACTIVE').order('joined_at', { ascending: true }),
    supabaseAdmin.from('coordinator_plans').select('plan, fee_yen, months'),
  ])
  if (error ?? pError) throw error ?? pError
  const own = contracts.get(ctx.organizationId) ?? []
  const current = own.find((c) => isContractActive({ status: c.status, startsOn: c.startsOn, endsOn: c.endsOn }, today)) ?? null
  const list = teams.get(ctx.organizationId) ?? []
  const municipality = list.find((t) => t.name === null)?.municipalityCode ?? null
  const { data: city, error: cError } = municipality
    ? await supabaseAdmin.from('municipalities').select('name').eq('code', municipality).maybeSingle()
    : { data: null, error: null }
  if (cError) throw cError
  const memberOf = new Map((members ?? []).map((m) => [m.user_id as string, m.id as string]))
  return {
    organizationId: ctx.organizationId,
    organizationName: ctx.rf.label,
    orgType: ctx.orgType,
    role: ctx.role,
    municipalityName: (city?.name as string | undefined) ?? null,
    // メンバーは所属の id で返す(人の id は画面に出さない)
    teams: list.map((t) => ({ id: t.id, name: t.name, nationwide: t.nationwide, regionCodes: t.regionCodes, issueAreas: t.issueAreas, membershipIds: t.memberIds.flatMap((u) => memberOf.get(u) ?? []) })),
    members: (members ?? []).map((m) => ({ id: m.id as string, role: m.role as string, displayName: (m.users as unknown as { display_name?: string } | null)?.display_name ?? '—', isMe: m.user_id === ctx.userId })),
    mailEnabled: (members ?? []).find((m) => m.user_id === ctx.userId)?.coordinator_mail_enabled !== false,
    contract: current,
    // 次の期間の契約(お試しのあとの本契約・更新)と、確認を待っている申し込み
    upcoming: own.filter((c) => c.status === 'ACTIVE' && c.startsOn !== null && c.startsOn > today),
    requested: own.find((c) => c.status === 'REQUESTED') ?? null,
    // 請求は、前の契約の分もまとめて新しい順に出す
    invoices: own.flatMap((c) => c.invoices).sort((a, b) => b.billedOn.localeCompare(a.billedOn)),
    // 本契約の申し込みで同意してもらう約款。決まっていなければ null(申し込みを受けない)
    terms: coordinatorTerms(),
    annual: (plans ?? []).find((p) => p.plan === 'ANNUAL') ?? null,
  }
}

// チームのメンバーを、所属の id で入れ替える(今いるメンバーだけ)
async function replaceMembers(teamId: string, organizationId: string, membershipIds: readonly string[]): Promise<void> {
  const { data, error } = membershipIds.length > 0
    ? await supabaseAdmin.from('organization_memberships').select('user_id').eq('organization_id', organizationId).eq('status', 'ACTIVE').in('id', [...membershipIds])
    : { data: [], error: null }
  if (error) throw error
  const wanted = (data ?? []).map((m) => m.user_id as string)
  if (wanted.length > 0) {
    const { error: uError } = await supabaseAdmin.from('coordinator_team_members').upsert(wanted.map((user_id) => ({ team_id: teamId, user_id })), { onConflict: 'team_id,user_id', ignoreDuplicates: true })
    if (uError) throw uError
  }
  let gone = supabaseAdmin.from('coordinator_team_members').delete().eq('team_id', teamId)
  if (wanted.length > 0) gone = gone.not('user_id', 'in', `(${wanted.join(',')})`)
  const { error: dError } = await gone
  if (dError) throw dError
}

export type SaveTeamResult = 'OK' | 'NOT_FOUND' | 'NAME_TAKEN' | 'TOO_MANY'

export async function saveTeam(organizationId: string, teamId: string | null, input: { name: string | null; assignment: AssignmentInput; membershipIds: string[] }): Promise<SaveTeamResult> {
  const row = { nationwide: input.assignment.nationwide, region_codes: input.assignment.regionCodes, issue_areas: input.assignment.issueAreas }
  let id = teamId
  if (id) {
    const { data: current, error: cError } = await supabaseAdmin.from('coordinator_teams').select('name').eq('id', id).eq('organization_id', organizationId).maybeSingle()
    if (cError) throw cError
    if (!current) return 'NOT_FOUND'
    // 団体全体の行は名前とメンバーを持たない
    const whole = current.name === null
    if (!whole && !input.name) return 'NOT_FOUND'
    const { error } = await supabaseAdmin.from('coordinator_teams').update(whole ? row : { ...row, name: input.name }).eq('id', id)
    if (error) {
      if (error.code === '23505') return 'NAME_TAKEN'
      throw error
    }
    if (whole) return 'OK'
  } else {
    if (!input.name) return 'NOT_FOUND'
    const { count, error: nError } = await supabaseAdmin.from('coordinator_teams').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId)
    if (nError) throw nError
    if ((count ?? 0) > TEAM_MAX) return 'TOO_MANY'
    const { data, error } = await supabaseAdmin.from('coordinator_teams').insert({ organization_id: organizationId, name: input.name, ...row }).select('id').single()
    if (error) {
      if (error.code === '23505') return 'NAME_TAKEN'
      throw error
    }
    id = data.id as string
  }
  await replaceMembers(id, organizationId, input.membershipIds)
  return 'OK'
}

export type CoordinatorSettings = Awaited<ReturnType<typeof loadSettings>>
