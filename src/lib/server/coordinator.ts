import 'server-only'

// コーディネーターの画面(#212)の読み込みと書き込み。使えるのは有効な契約のある団体だけ(requireCoordinator)。
// 見える相談の範囲は visibility.ts(承認済みの支援団体と同じ)、担当の決まりは src/lib/domain/coordinator.ts
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { consulteeWithdrew, isOwnCase, supporterCaseAccess, visibleCases, type CaseForVisibility } from '@/lib/domain/visibility'
import { isListedSupporter } from '@/lib/domain/publicSupporter'
import { caseMatch, matchTier, type CaseMatch } from '@/lib/domain/caseRanking'
import {
  assignmentMatch, inScope, coordinatorKind, rankAssigned, scopeCounts,
  type AssignableCase, type Assignment, type AssignmentInput, type CoordinatorOrgType, type CoordinatorScope, type ScopeCounts,
} from '@/lib/domain/coordinator'
import { requireFace } from './supportAuth'
import { decorate, loadSupportCase, type ResolvedFace, type SupportCaseItem } from './supportCases'
import { requireMfaForSensitive } from './mfaPolicy'
import { withoutUnchoosable, type OfferedBy } from './offerStanding'
import { myOrgRole, type OrgRole } from './orgAccess'
import { listPublicSupporters } from './publicSupporters'
import { loadSuggestions } from './suggestions'
import { CASE_COLUMNS, type CaseRow } from './caseAccess'

const ACTIVE_OFFER = ['PENDING', 'INVITED', 'ACCEPTED']
export const COORDINATOR_PAGE_SIZE = 50
// 一度に読む相談の上限(軽い列だけ)。#211 の FIND_RANK_LIMIT と同じ考え方
const LIST_LIMIT = 2000
const DB_PAGE = 1000

export type CoordinatorContext = { userId: string; rf: ResolvedFace; organizationId: string; orgType: CoordinatorOrgType; role: OrgRole }

export async function requireCoordinator(request: Request, faceParam: string | null, options: { owner?: boolean } = {}): Promise<CoordinatorContext | { response: NextResponse }> {
  const auth = await requireFace(request, faceParam)
  if ('response' in auth) return auth
  const forbidden = { response: NextResponse.json({ error: 'コーディネーターの画面は使えません', code: 'NOT_COORDINATOR' }, { status: 403 }) }
  if (auth.rf.face.kind !== 'ORGANIZATION' || !auth.rf.isCoordinator) return forbidden
  const organizationId = auth.rf.face.organizationId
  const [role, { data: org, error }] = await Promise.all([
    myOrgRole(auth.userId, organizationId),
    supabaseAdmin.from('organizations').select('org_type').eq('id', organizationId).maybeSingle(),
  ])
  const kind = coordinatorKind(org?.org_type as string | undefined)
  if (error || !role || !kind) return forbidden
  if (options.owner && role !== 'OWNER') return { response: NextResponse.json({ error: '変えられるのは、管理者だけです', code: 'OWNER_ONLY' }, { status: 403 }) }
  return { userId: auth.userId, rf: auth.rf, organizationId, orgType: kind, role }
}

// ---------------------------------------------------------------------------
// 担当(団体全体とチーム)
// ---------------------------------------------------------------------------
// name が null の行は団体全体
export type CoordinatorTeam = Assignment & { id: string; name: string | null; memberIds: string[] }

type TeamRow = { id: string; organization_id: string; name: string | null; nationwide: boolean; region_codes: string[]; municipality_code: string | null; issue_areas: string[] }

export async function loadTeams(organizationIds: readonly string[]): Promise<Map<string, CoordinatorTeam[]>> {
  const map = new Map<string, CoordinatorTeam[]>()
  if (organizationIds.length === 0) return map
  const { data, error } = await supabaseAdmin
    .from('coordinator_teams')
    .select('id, organization_id, name, nationwide, region_codes, municipality_code, issue_areas')
    .in('organization_id', [...organizationIds])
    .order('created_at', { ascending: true })
  if (error) throw error
  const rows = (data ?? []) as TeamRow[]
  const { data: members, error: mError } = rows.length > 0
    ? await supabaseAdmin.from('coordinator_team_members').select('team_id, user_id').in('team_id', rows.map((r) => r.id))
    : { data: [], error: null }
  if (mError) throw mError
  for (const r of rows) {
    const team: CoordinatorTeam = {
      id: r.id, name: r.name, nationwide: r.nationwide, regionCodes: r.region_codes, municipalityCode: r.municipality_code, issueAreas: r.issue_areas,
      memberIds: (members ?? []).filter((m) => m.team_id === r.id).map((m) => m.user_id as string),
    }
    map.set(r.organization_id, [...(map.get(r.organization_id) ?? []), team])
  }
  return map
}

// 開いた人の担当: 選んだチーム → 自分が入っているチーム → 団体全体
export function teamFor(teams: readonly CoordinatorTeam[], userId: string, teamId: string | null): CoordinatorTeam | null {
  return teams.find((t) => t.id === teamId)
    ?? teams.find((t) => t.name !== null && t.memberIds.includes(userId))
    ?? teams.find((t) => t.name === null)
    ?? null
}

export async function saveWholeAssignment(organizationId: string, a: AssignmentInput): Promise<void> {
  const row = { nationwide: a.nationwide, region_codes: a.regionCodes, municipality_code: a.municipalityCode, issue_areas: a.issueAreas }
  const { data, error } = await supabaseAdmin.from('coordinator_teams').update(row).eq('organization_id', organizationId).is('name', null).select('id')
  if (error) throw error
  if ((data ?? []).length > 0) return
  const { error: iError } = await supabaseAdmin.from('coordinator_teams').insert({ organization_id: organizationId, name: null, ...row })
  if (iError) throw iError
}

// ---------------------------------------------------------------------------
// 24 時間たっても申し出のない相談
// ---------------------------------------------------------------------------
type LightRow = {
  id: string; status: CaseRow['status']; visibility: string; subject_type: CaseRow['subject_type']; subject_organization_id: string | null; owner_user_id: string | null; assignee_user_id: string | null
  is_sensitive: boolean; is_minor: boolean; consultee_withdrawn_at: string | null; region_code: string | null; municipality_code: string | null; created_at: string; escalated_at: string; indicators: unknown
}

export type UnmatchedCase = LightRow & { assignable: AssignableCase }

const LIGHT_COLUMNS = 'id, status, visibility, subject_type, subject_organization_id, owner_user_id, assignee_user_id, is_sensitive, is_minor, consultee_withdrawn_at, region_code, municipality_code, created_at, escalated_at, indicators:intake_qna->indicators'

export function indicatorCodesOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
}

// 政令市の区 → 市
export async function municipalityParents(codes: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(codes.filter((c): c is string => Boolean(c)))]
  const map = new Map<string, string>()
  for (let i = 0; i < wanted.length; i += 200) {
    const { data, error } = await supabaseAdmin.from('municipalities').select('code, parent_code').in('code', wanted.slice(i, i + 200)).not('parent_code', 'is', null)
    if (error) throw error
    for (const r of data ?? []) map.set(r.code as string, r.parent_code as string)
  }
  return map
}

// 申し出(申し出中・招かれた・選ばれた)のある相談の id。止めた支え手などの、相談者が選べない申し出は数えない
export async function caseIdsWithOffers(caseIds: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>()
  for (let i = 0; i < caseIds.length; i += 200) {
    const { data, error } = await supabaseAdmin.from('offers').select('case_id, status, supporter_kind, supporter_user_id, supporter_organization_id').in('case_id', caseIds.slice(i, i + 200)).in('status', ACTIVE_OFFER)
    if (error) throw error
    for (const o of await withoutUnchoosable((data ?? []) as (OfferedBy & { case_id: string; status: string })[])) found.add(o.case_id)
  }
  return found
}

// since: この時刻よりあとに 24 時間たった相談だけ(朝のメール)
export async function unmatchedCases(options: { since?: string } = {}): Promise<UnmatchedCase[]> {
  const rows: LightRow[] = []
  for (let from = 0; from < LIST_LIMIT; from += DB_PAGE) {
    let q = supabaseAdmin.from('cases').select(LIGHT_COLUMNS).eq('status', 'OPEN').eq('visibility', 'LISTED').not('escalated_at', 'is', null)
    if (options.since) q = q.gt('escalated_at', options.since)
    const { data, error } = await q.order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + DB_PAGE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as unknown as LightRow[]))
    if ((data ?? []).length < DB_PAGE) break
  }
  const [offered, parents] = await Promise.all([caseIdsWithOffers(rows.map((r) => r.id)), municipalityParents(rows.map((r) => r.municipality_code))])
  // 相談者が退会した相談は、一覧にも朝のメールの件数にも入れない(#224)
  return rows.filter((r) => !offered.has(r.id) && !consulteeWithdrew(r)).map((r) => ({
    ...r,
    assignable: {
      subjectType: r.subject_type,
      indicatorCodes: indicatorCodesOf(r.indicators),
      regionCode: r.region_code,
      municipalityCode: r.municipality_code,
      municipalityParentCode: r.municipality_code ? parents.get(r.municipality_code) ?? null : null,
    },
  }))
}

export type CoordinatorCaseItem = SupportCaseItem & { nudges: number }

// 担当と突き合わせるのは、中身を見せてよい相談だけ(visibility.ts の visibleCases)。
// 2段階認証がまだで伏せている相談は、担当の件数にも一覧にも入れず、担当や切り替えによらない全体の数(lockedCount)だけを返す
export async function coordinatorList(rf: ResolvedFace, team: Assignment, scope: CoordinatorScope, offset: number): Promise<{ counts: ScopeCounts; cases: CoordinatorCaseItem[]; lockedCount: number; hasMore: boolean; nextOffset: number }> {
  const { open, lockedCount } = visibleCases(await unmatchedCases(), rf.face, { requireMfaForSensitive: requireMfaForSensitive() })
  const all = open.map((c) => ({ id: c.id, createdAt: c.created_at, match: assignmentMatch(c.assignable, team) }))
  const counts = scopeCounts(all.map((c) => c.match), team)
  const ranked = rankAssigned(all.filter((c) => inScope(c.match, team, scope)))
  const page = ranked.slice(offset, offset + COORDINATOR_PAGE_SIZE)
  if (page.length === 0) return { counts, cases: [], lockedCount, hasMore: false, nextOffset: offset }
  const ids = page.map((c) => c.id)
  const [{ data, error }, { data: nudges, error: nError }] = await Promise.all([
    supabaseAdmin.from('cases').select(CASE_COLUMNS).in('id', ids),
    supabaseAdmin.from('coordinator_nudges').select('case_id').in('case_id', ids),
  ])
  if (error ?? nError) throw error ?? nError
  const byId = new Map(((data ?? []) as CaseRow[]).map((r) => [r.id, r]))
  const matchById = new Map<string, CaseMatch>(page.map((c) => [c.id, c.match]))
  // 読み直すあいだに機微になった・退会した相談は、行ごと落とす
  const items = (await decorate(ids.flatMap((id) => byId.get(id) ?? []), rf, Date.now())).filter((i) => !i.locked && !i.consulteeWithdrawn)
  return {
    counts,
    cases: items.map((i) => ({ ...i, match: matchById.get(i.id) ?? null, nudges: (nudges ?? []).filter((n) => n.case_id === i.id).length })),
    lockedCount,
    hasMore: offset + page.length < ranked.length,
    nextOffset: offset + page.length,
  }
}

// ---------------------------------------------------------------------------
// 声をかけた相談のその後
// ---------------------------------------------------------------------------
export type NudgedState = 'waiting' | 'offered' | 'supporting' | 'resolved' | 'closed'
// title が null = 2段階認証がまだ(locked)か、もう見えない相談(番号と状態だけを出す)
// consulteeWithdrawn = 相談者が退会した相談(#224)。画面は「相談者が退会しました」とだけ出す
export type NudgedCase = { id: string; displayId: string; title: string | null; locked: boolean; consulteeWithdrawn: boolean; state: NudgedState; byNudged: boolean; nudgedAt: string }

const NUDGED_LIMIT = 50

export async function nudgedCases(rf: ResolvedFace, organizationId: string): Promise<NudgedCase[]> {
  const { data: nudges, error } = await supabaseAdmin
    .from('coordinator_nudges').select('case_id, target_organization_id, created_at')
    .eq('coordinator_organization_id', organizationId).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  const ids = [...new Set((nudges ?? []).map((n) => n.case_id as string))].slice(0, NUDGED_LIMIT)
  if (ids.length === 0) return []
  const [{ data: cases, error: cError }, { data: offers, error: oError }] = await Promise.all([
    supabaseAdmin.from('cases').select('id, display_id, title, status, visibility, subject_type, subject_organization_id, owner_user_id, assignee_user_id, is_sensitive, is_minor, consultee_withdrawn_at').in('id', ids),
    supabaseAdmin.from('offers').select('case_id, supporter_kind, supporter_user_id, supporter_organization_id, status').in('case_id', ids).in('status', ACTIVE_OFFER),
  ])
  if (cError ?? oError) throw cError ?? oError
  const counted = await withoutUnchoosable((offers ?? []) as (OfferedBy & { case_id: string; status: string })[])
  const byId = new Map(((cases ?? []) as (CaseForVisibility & { id: string; display_id: string; title: string })[]).map((c) => [c.id, c]))
  return ids.flatMap((id) => {
    const c = byId.get(id)
    // 自分の相談・自分の団体の相談は、支える側には行ごと出さない(visibility.ts)
    if (!c || isOwnCase(c, rf.face)) return []
    const caseOffers = counted.filter((o) => o.case_id === id)
    const targets = new Set((nudges ?? []).filter((n) => n.case_id === id).map((n) => n.target_organization_id as string))
    const mine = caseOffers.filter((o) => o.supporter_organization_id === organizationId)
    const access = supporterCaseAccess(c, rf.face, { involved: mine.length > 0, supporting: mine.some((o) => o.status === 'ACCEPTED'), requireMfaForSensitive: requireMfaForSensitive() })
    const state: NudgedState = c.status === 'OPEN' ? (caseOffers.length > 0 ? 'offered' : 'waiting') : c.status === 'MATCHED' ? 'supporting' : c.status === 'RESOLVED' ? 'resolved' : 'closed'
    return [{
      id, state,
      displayId: c.display_id,
      locked: access === 'LOCKED',
      consulteeWithdrawn: consulteeWithdrew(c),
      title: access === 'FULL' ? c.title : null,
      byNudged: caseOffers.some((o) => o.supporter_organization_id !== null && targets.has(o.supporter_organization_id)),
      nudgedAt: (nudges ?? []).find((n) => n.case_id === id)?.created_at as string,
    }]
  })
}

// ---------------------------------------------------------------------------
// 相談を開いた画面
// ---------------------------------------------------------------------------
export type SuggestedOrg = {
  entryId: string
  name: string
  // registered = 登録済み(声をかけられる) / unregistered = 未登録の団体 / window = 公的な窓口(電話とサイトだけ)
  kind: 'registered' | 'unregistered' | 'window'
  organizationId: string | null
  phone: string | null
  website: string | null
  // 運営に頼んだ日
  recruitedAt: string | null
}
export type LocalOrg = { organizationId: string; name: string; issueAreas: string[]; match: CaseMatch }
export type CoordinatorCaseDetail = { suggested: SuggestedOrg[]; orgs: LocalOrg[]; nudged: { organizationId: string; at: string }[] }

export async function coordinatorCaseDetail(ctx: CoordinatorContext, caseId: string): Promise<CoordinatorCaseDetail | null> {
  const loaded = await loadSupportCase(ctx.rf, caseId)
  if (!loaded?.caseRow) return null
  const c = loaded.caseRow
  const [saved, orgs, { data: nudges, error: nError }, { data: recruits, error: rError }] = await Promise.all([
    loadSuggestions(caseId),
    listPublicSupporters({ limit: 500 }),
    supabaseAdmin.from('coordinator_nudges').select('target_organization_id, created_at').eq('case_id', caseId),
    supabaseAdmin.from('coordinator_recruits').select('directory_entry_id, created_at').eq('case_id', caseId),
  ])
  if (nError ?? rError) throw nError ?? rError
  const entries = saved.flatMap((s) => (s.entry ? [s.entry] : []))
  const { data: claimed, error: eError } = entries.length > 0
    ? await supabaseAdmin.from('directory_entries').select('id, claimed_organization_id').in('id', entries.map((e) => e.id)).eq('claim_status', 'CLAIMED')
    : { data: [], error: null }
  if (eError) throw eError
  const listed = new Set(orgs.map((o) => o.id))
  const suggested = entries.map((e): SuggestedOrg => {
    const organizationId = ((claimed ?? []).find((x) => x.id === e.id)?.claimed_organization_id as string | null | undefined) ?? null
    const registered = organizationId !== null && listed.has(organizationId)
    // 電話番号は、出典で照合が取れたものだけ出す(相談者の画面と同じ)
    const phoneOk = e.verification_status === 'SOURCE_OFFICIAL' || e.verification_status === 'VERIFIED'
    return {
      entryId: e.id,
      name: e.name,
      kind: e.kind !== 'ORGANIZATION' ? 'window' : registered ? 'registered' : 'unregistered',
      organizationId: registered ? organizationId : null,
      phone: phoneOk ? e.phone : null,
      website: e.website_url,
      recruitedAt: ((recruits ?? []).find((x) => x.directory_entry_id === e.id)?.created_at as string | undefined) ?? null,
    }
  })
  const shown = new Set(suggested.flatMap((s) => (s.organizationId ? [s.organizationId] : [])))
  const target = { subjectType: c.subject_type, indicatorCodes: indicatorCodesOf(c.intake_qna?.indicators), regionCode: c.region_code }
  const ranked = orgs
    // 自分の団体・もう上に出ている団体・相談した団体自身には声をかけない
    .filter((o) => o.id !== ctx.organizationId && !shown.has(o.id) && o.id !== c.subject_organization_id)
    .map((o) => ({ organizationId: o.id, name: o.name, issueAreas: o.issueAreas, match: caseMatch(target, { areas: o.issueAreas, regionCodes: o.areas.map((a) => a.region_code), nationwide: o.nationwide }) }))
    .sort((a, b) => matchTier(a.match) - matchTier(b.match) || a.name.localeCompare(b.name, 'ja'))
  return { suggested, orgs: ranked, nudged: (nudges ?? []).map((n) => ({ organizationId: n.target_organization_id as string, at: n.created_at as string })) }
}

// 団体に声をかけたり、運営に連絡を頼んだりできる相談か。24 時間たっても申し出がない、受付中の相談だけ
export async function askable(caseId: string): Promise<'OK' | 'NOT_OPEN' | 'HAS_OFFER' | 'TOO_EARLY'> {
  const [{ data: c, error }, offered] = await Promise.all([
    supabaseAdmin.from('cases').select('status, escalated_at').eq('id', caseId).single(),
    caseIdsWithOffers([caseId]),
  ])
  if (error) throw error
  if (c.status !== 'OPEN') return 'NOT_OPEN'
  if (offered.has(caseId)) return 'HAS_OFFER'
  return c.escalated_at === null ? 'TOO_EARLY' : 'OK'
}

export type NudgeResult = { ok: true; memberIds: string[]; displayId: string } | { ok: false; code: 'NOT_FOUND' | 'NOT_OPEN' | 'HAS_OFFER' | 'TOO_EARLY' | 'NOT_LISTED' | 'SELF' | 'ALREADY' }

// 声をかける。相手は公開の一覧に載る支援団体だけで、相談した団体自身は除く。1 つの相談につき、同じ団体には 1 回
export async function nudge(ctx: CoordinatorContext, caseId: string, targetId: string, message: string | null): Promise<NudgeResult> {
  const loaded = await loadSupportCase(ctx.rf, caseId)
  if (!loaded?.caseRow) return { ok: false, code: 'NOT_FOUND' }
  const state = await askable(caseId)
  if (state !== 'OK') return { ok: false, code: state }
  if (targetId === ctx.organizationId || targetId === loaded.caseRow.subject_organization_id) return { ok: false, code: 'SELF' }
  const { data: target, error } = await supabaseAdmin.from('organizations').select('id, vetting_status, status, application').eq('id', targetId).maybeSingle()
  if (error) throw error
  if (!target || !isListedSupporter(target)) return { ok: false, code: 'NOT_LISTED' }
  const { error: iError } = await supabaseAdmin.from('coordinator_nudges').insert({
    case_id: caseId, coordinator_organization_id: ctx.organizationId, target_organization_id: targetId, message, created_by_user_id: ctx.userId,
  })
  if (iError) {
    if (iError.code === '23505') return { ok: false, code: 'ALREADY' }
    throw iError
  }
  const { data: members } = await supabaseAdmin.from('organization_memberships').select('user_id').eq('organization_id', targetId).eq('status', 'ACTIVE')
  return { ok: true, memberIds: (members ?? []).map((m) => m.user_id as string), displayId: loaded.caseRow.display_id }
}

// 声をかけられた支援団体のホームに出す欄。申し出るか、受付が終わると消える
export type ReceivedNudge = { from: string; message: string | null; at: string; item: SupportCaseItem }

export async function receivedNudges(rf: ResolvedFace): Promise<ReceivedNudge[]> {
  if (rf.face.kind !== 'ORGANIZATION') return []
  const { data: rows, error } = await supabaseAdmin
    .from('coordinator_nudges').select('case_id, coordinator_organization_id, message, created_at, cases!inner(status)')
    // 受付中の相談に絞ってから数を切る(終わった相談の声かけで埋まらないように)
    .eq('target_organization_id', rf.face.organizationId).eq('cases.status', 'OPEN').order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  if (!rows || rows.length === 0) return []
  const [{ data: cases, error: cError }, { data: orgs, error: oError }] = await Promise.all([
    supabaseAdmin.from('cases').select(CASE_COLUMNS).in('id', rows.map((r) => r.case_id as string)).eq('status', 'OPEN'),
    supabaseAdmin.from('organizations').select('id, name').in('id', [...new Set(rows.map((r) => r.coordinator_organization_id as string))]),
  ])
  if (cError ?? oError) throw cError ?? oError
  const items = new Map((await decorate((cases ?? []) as CaseRow[], rf, Date.now())).map((i) => [i.id, i]))
  return rows.flatMap((r) => {
    const item = items.get(r.case_id as string)
    if (!item || item.consulteeWithdrawn || (item.myOfferStatus !== null && item.myOfferStatus !== 'WITHDRAWN')) return []
    return [{ from: ((orgs ?? []).find((o) => o.id === r.coordinator_organization_id)?.name as string | undefined) ?? '—', message: item.locked ? null : (r.message as string | null), at: r.created_at as string, item }]
  })
}
