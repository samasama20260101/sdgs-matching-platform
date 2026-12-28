import 'server-only'

// 支える側から見える相談(盤 20・22)。見える範囲は src/lib/domain/visibility.ts だけで決める。
// 顔(立場)は「団体の一員として(どの団体か)」か「個人として」。URL の face=org:<id> / face=individual
import { supabaseAdmin } from '@/lib/supabase/server'
import { offerBlock, opensSensitive, supporterCaseAccess, visibleCases, type CaseAccess as Access, type CaseForVisibility, type OfferBlock, type SupporterFace } from '@/lib/domain/visibility'
import { optionsFor } from '@/lib/domain/intake'
import { caseAreaGoals, isAreaSubject, type AreaSubject } from '@/lib/domain/supportAreas'
import type { LastMessage } from '@/lib/domain/talk'
import { lastMessagesFor } from './lastMessages'
import { openReplyWaits } from './replyWaits'
import { isReplyOverdue } from '@/lib/domain/replyReminder'
import { CASE_COLUMNS, type CaseRow, type OfferRow } from './caseAccess'
import { caseMatch, rankCases, type CaseMatch } from '@/lib/domain/caseRanking'

export type FaceKey = { kind: 'ORGANIZATION'; organizationId: string } | { kind: 'INDIVIDUAL' }

export function parseFaceParam(value: string | null): FaceKey | null {
  if (!value) return null
  if (value === 'individual') return { kind: 'INDIVIDUAL' }
  const m = /^org:([0-9a-f-]{36})$/i.exec(value)
  return m ? { kind: 'ORGANIZATION', organizationId: m[1].toLowerCase() } : null
}

export { requireMfaForSensitive } from './mfaPolicy'
import { requireMfaForSensitive } from './mfaPolicy'
import { effectiveServiceAreas, type ServiceAreaRow } from '@/lib/domain/serviceAreas'
import { isSupporterPurpose } from '@/lib/domain/publicSupporter'
import { supportStanding } from '@/lib/domain/coordinator'
import { todayInTokyo } from '@/lib/domain/age'
import { loadContractPeriods } from './coordinatorContracts'

// areas: 団体の取り組む社会課題(organizations.issue_areas)・個人の得意なこと(supporter_profiles.skill_areas)。一覧の並びにだけ使う(#211)
export type ResolvedFace = { face: SupporterFace; key: FaceKey; label: string; phoneVerified: boolean; regionCodes: string[]; country: string; nationwide: boolean; isCoordinator: boolean; areas: string[] }

// 顔を確かめる(その団体に今いるか・個人の支え手として登録しているか)。活動地域も一緒に読む。
// 支える側の API は毎回ここを通るので、その顔の分だけを 1 回の往復(並べた問い合わせ)で読む(性能のレビュー 11/5)。
// 決まりは loadFaces と同じ: 所属は ACTIVE、団体は ARCHIVED でない、コーディネーターは有効な契約のある団体だけ(#212)。
// 相談のための団体は支える側の顔にならない(#131。src/lib/domain/orgVetting.ts)
type FaceMembershipRow = { organizations: { name: string; vetting_status: string; status: string; region_country: string | null; prefecture: string | null; application: unknown; issue_areas: string[] | null } | null }

export async function resolveFace(userId: string, key: FaceKey, aal: 'aal1' | 'aal2'): Promise<ResolvedFace | null> {
  if (key.kind === 'INDIVIDUAL') {
    const { data: p, error } = await supabaseAdmin
      .from('supporter_profiles')
      .select('real_name, phone_verified_at, status, region_country, region_code, skill_areas')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    if (!p) return null
    return {
      face: { kind: 'INDIVIDUAL', userId, profileActive: p.status !== 'SUSPENDED' },
      key,
      label: p.real_name as string,
      phoneVerified: Boolean(p.phone_verified_at),
      regionCodes: p.region_code ? [p.region_code as string] : [],
      country: (p.region_country as string | null) ?? 'JP',
      nationwide: false,
      isCoordinator: false,
      areas: (p.skill_areas as string[] | null) ?? [],
    }
  }
  const [membership, areas, contracts] = await Promise.all([
    supabaseAdmin
      .from('organization_memberships')
      .select('organizations(name, vetting_status, status, region_country, prefecture, application, issue_areas)')
      .eq('user_id', userId)
      .eq('organization_id', key.organizationId)
      .eq('status', 'ACTIVE')
      .limit(1)
      .maybeSingle(),
    supabaseAdmin.from('supporter_service_areas').select('region_code, is_nationwide').eq('organization_id', key.organizationId),
    loadContractPeriods([key.organizationId]),
  ])
  const failed = membership.error ?? areas.error
  if (failed) throw failed
  const org = (membership.data as FaceMembershipRow | null)?.organizations
  if (!org || org.status === 'ARCHIVED' || !isSupporterPurpose(org.application)) return null
  const standing = supportStanding(org.vetting_status, contracts.get(key.organizationId) ?? [], todayInTokyo())
  // 活動地域の決まりは公開の団体ページと同じ(登録した地域だけ。なければ申し込みのときの都道府県)
  const served = effectiveServiceAreas((areas.data ?? []) as ServiceAreaRow[], org.prefecture)
  return {
    face: {
      kind: 'ORGANIZATION',
      userId,
      organizationId: key.organizationId,
      organizationApproved: standing.canSupport,
      keepsOngoing: standing.keepsOngoing,
      membershipActive: true,
      mfaVerified: aal === 'aal2',
    },
    key,
    label: org.name,
    phoneVerified: true,
    regionCodes: served.regionCodes,
    country: org.region_country ?? 'JP',
    nationwide: served.nationwide,
    isCoordinator: standing.isCoordinator,
    areas: org.issue_areas ?? [],
  }
}

function myOffer(offers: OfferRow[], rf: ResolvedFace): OfferRow | undefined {
  return offers.find((o) =>
    rf.face.kind === 'INDIVIDUAL'
      ? o.supporter_kind === 'INDIVIDUAL' && o.supporter_user_id === rf.face.userId
      : o.supporter_kind === 'ORGANIZATION' && o.supporter_organization_id === rf.face.organizationId)
}

export type SupportCaseItem = {
  id: string
  locked: boolean
  // 相談者が退会した相談(#224)。題・本文などは DB に残っているので、title と、相談の中身が分かる欄は、ここで必ず空にして渡す
  consulteeWithdrawn: boolean
  title: string | null
  // 分類した1つ目の指標(届けるときに AI が選んだもの。v2 の初めの相談は本人が選んだもの)。日本語以外の画面で、題をその訳に替えるために使う(caseTitle)
  firstIndicator: string | null
  status: CaseRow['status']
  subjectType: CaseRow['subject_type']
  subjectName: string | null
  indicators: { code: string; text: string; source: 'SELF' | 'AI'; status: string }[]
  // 支える側の大項目(相談者の種類ごとの名前で出す。src/lib/domain/supportAreas.ts)
  areaGoals: number[]
  urgent: boolean
  isMinor: boolean
  isSensitive: boolean
  regionCode: string | null
  // 地域の名前(regions の name_local と name_en)。札に「JP-13」と出さない(画面の見直し 所見 3)
  regionName: { local: string; en: string | null } | null
  country: string | null
  language: string
  waitingHours: number
  offersCount: number
  myOfferStatus: OfferRow['status'] | null
  // 関わっている相談の一覧(やりとり・ホーム)でだけ入れる
  lastMessage?: LastMessage | null
  // こちらの返事を待っている相談(#241)。since = 待っている最初のメッセージの時刻 / overdue = 返事の目安の 3 営業日を過ぎた
  replyWait?: { since: string; overdue: boolean } | null
  createdAt: string
  canOffer: boolean
  // 申し出られない理由(画面の案内の出し分け)。申し出られるなら null
  offerBlock: OfferBlock | null
  // 相談をさがす一覧でだけ入れる: この顔の社会課題・地域に合うか(並びの理由を札に出す。#211)
  match?: CaseMatch | null
}

function indicatorText(subject: CaseRow['subject_type'], code: string): string {
  return optionsFor(subject).find((o) => o.id === code)?.text ?? code
}

export async function decorate(rows: CaseRow[], rf: ResolvedFace, nowMs: number): Promise<SupportCaseItem[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const orgIds = [...new Set(rows.map((r) => r.subject_organization_id).filter((v): v is string => Boolean(v)))]
  // 地域は外部キーの JOIN を使わず、2 回に分けて取る(AGENTS.md)
  const regionCodes = [...new Set(rows.map((r) => r.region_code).filter((v): v is string => Boolean(v)))]
  const [{ data: offers }, { data: indicators }, { data: orgs }, { data: regions }] = await Promise.all([
    supabaseAdmin.from('offers').select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status, accepted_order, message, invited_by_offer_id, created_at').in('case_id', ids),
    supabaseAdmin.from('case_indicators').select('case_id, indicator_code, source, status').in('case_id', ids).in('source', ['SELF', 'AI']).neq('status', 'REJECTED'),
    orgIds.length ? supabaseAdmin.from('organizations').select('id, name').in('id', orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    regionCodes.length ? supabaseAdmin.from('regions').select('code, name_local, name_en').in('code', regionCodes) : Promise.resolve({ data: [] as { code: string; name_local: string; name_en: string | null }[] }),
  ])
  const regionName = new Map((regions ?? []).map((r) => [r.code as string, { local: r.name_local as string, en: (r.name_en as string | null) ?? null }]))
  const byCase = new Map<string, OfferRow[]>()
  for (const o of (offers ?? []) as OfferRow[]) byCase.set(o.case_id, [...(byCase.get(o.case_id) ?? []), o])
  const indByCase = new Map<string, { indicator_code: string; source: 'SELF' | 'AI'; status: string }[]>()
  for (const i of indicators ?? []) indByCase.set(i.case_id as string, [...(indByCase.get(i.case_id as string) ?? []), i as { indicator_code: string; source: 'SELF' | 'AI'; status: string }])
  const orgName = new Map((orgs ?? []).map((o) => [o.id, o.name]))

  return rows.flatMap((c) => {
    const caseOffers = byCase.get(c.id) ?? []
    const mine = myOffer(caseOffers, rf)
    const involved = Boolean(mine && ['PENDING', 'INVITED', 'ACCEPTED'].includes(mine.status))
    const access: Access = supporterCaseAccess(c, rf.face, { involved, supporting: mine?.status === 'ACCEPTED', requireMfaForSensitive: requireMfaForSensitive() })
    if (access === 'NONE') return []
    const gone = access === 'WITHDRAWN'
    const locked = access === 'LOCKED'
    // 中身を渡してよいのは FULL だけ
    const hidden = access !== 'FULL'
    const block = offerBlock(c, rf.face, { alreadyOffered: Boolean(mine && mine.status !== 'WITHDRAWN' && mine.status !== 'DECLINED'), phoneVerified: rf.phoneVerified, requireMfaForSensitive: requireMfaForSensitive() })
    return [{
      id: c.id,
      locked,
      consulteeWithdrawn: gone,
      title: hidden ? null : c.title,
      firstIndicator: hidden ? null : c.intake_qna?.indicators?.[0] ?? null,
      status: c.status,
      subjectType: c.subject_type,
      // 2段階認証がまだ(LOCKED)なら、相談者の会社・地域の名前・地域・印・言語・申し出の数も出さない(セキュリティのレビュー 11/5)
      subjectName: !hidden && c.subject_organization_id ? orgName.get(c.subject_organization_id) ?? null : null,
      // 同じ番号を本人と AI の両方が挙げた v2 の初めの相談は、1つにまとめる
      indicators: hidden ? [] : (indByCase.get(c.id) ?? []).filter((i, n, all) => all.findIndex((x) => x.indicator_code === i.indicator_code) === n).map((i) => ({ code: i.indicator_code, text: indicatorText(c.subject_type, i.indicator_code), source: i.source, status: i.status })),
      areaGoals: hidden || !isAreaSubject(c.subject_type) ? [] : caseAreaGoals(c.subject_type, (indByCase.get(c.id) ?? []).map((i) => i.indicator_code)),
      urgent: !hidden && c.urgency === 'High',
      isMinor: !hidden && c.is_minor,
      isSensitive: !hidden && c.is_sensitive,
      regionCode: hidden ? null : c.region_code,
      regionName: !hidden && c.region_code ? regionName.get(c.region_code) ?? null : null,
      country: hidden ? null : c.region_country,
      language: hidden ? '' : c.locale,
      waitingHours: Math.max(0, Math.floor((nowMs - new Date(c.created_at).getTime()) / 3_600_000)),
      createdAt: c.created_at,
      offersCount: hidden ? 0 : caseOffers.filter((o) => ['PENDING', 'ACCEPTED'].includes(o.status)).length,
      myOfferStatus: mine?.status ?? null,
      canOffer: block === null,
      offerBlock: block,
    }]
  })
}

// コーディネーターの一覧(24 時間申し出のない相談)は src/lib/server/coordinator.ts
// localOnly: 活動地域の相談だけ(既定は全国。#211、2026-12-14 代表了承「見える範囲で壁を作らない」)
// offset: 何件目から。1 回に FIND_PAGE_SIZE 件
export type FindFilters = { subject: AreaSubject | null; category: number | null; localOnly: boolean; involvement: 'all' | 'notOffered' | 'mine'; offset?: number }
export const FIND_PAGE_SIZE = 50
// 合う順に並べるために一度に読む相談の上限(軽い列だけ)。受付中の相談がこれを超えたら、古い順にここまでを並べる
export const FIND_RANK_LIMIT = 2000

type RankRow = CaseForVisibility & { id: string; region_code: string | null; created_at: string; indicators: unknown }
const RANK_COLUMNS = 'id, status, visibility, subject_type, subject_organization_id, owner_user_id, assignee_user_id, is_sensitive, is_minor, consultee_withdrawn_at, region_code, created_at, indicators:intake_qna->indicators'

// 絞り込みは DB の中で行い、件数で切る前に絞る(性能のレビュー 11/5: 古い順の 200 件で切ってから JS で絞っていたので、
// 受付中の相談が 200 件を超えると新しい相談が出なくなり、大項目で絞ると 0 件に見えることもあった)。
// 並べ方は src/lib/domain/caseRanking.ts(社会課題と地域が合う相談を上に、同じなら待っている時間が長い順。#211)。
// 並べるのは絞り込んだあとの全件で、軽い列だけを読んで並べ、その頁の分だけ中身を読む。
// 種類・大項目・地域で絞って並べるのは、中身を見せてよい相談だけ。伏せている相談は、絞り込みによらない数(lockedCount)だけを返す。
// 見えない相談は、並べる前に除く(続きがあるか・続きの位置にも数えない)
export async function findCases(rf: ResolvedFace, filters: FindFilters): Promise<{ items: SupportCaseItem[]; lockedCount: number; hasMore: boolean; nextOffset: number }> {
  const offset = Math.max(0, Math.floor(filters.offset ?? 0))
  const requireMfa = requireMfaForSensitive()

  let oq = supabaseAdmin.from('offers').select('case_id, status')
  oq = rf.face.kind === 'INDIVIDUAL' ? oq.eq('supporter_kind', 'INDIVIDUAL').eq('supporter_user_id', rf.face.userId) : oq.eq('supporter_organization_id', rf.face.organizationId)
  const { data: offers, error: oErr } = await oq.limit(1000)
  if (oErr) throw oErr
  const mine = (offers ?? []) as Pick<OfferRow, 'case_id' | 'status'>[]
  const involved = new Set(mine.filter((o) => ['PENDING', 'INVITED', 'ACCEPTED'].includes(o.status)).map((o) => o.case_id))
  const supporting = new Set(mine.filter((o) => o.status === 'ACCEPTED').map((o) => o.case_id))
  const split = (rows: unknown) => visibleCases((rows ?? []) as RankRow[], rf.face, {
    requireMfaForSensitive: requireMfa,
    offerOf: (c) => ({ involved: involved.has(c.id), supporting: supporting.has(c.id) }),
  })
  // 関わり: 自分の顔の申し出で絞る(伏せている相談の中身とは関係がないので、伏せた数にもかける)
  const listed = () => {
    const q = supabaseAdmin.from('cases').select(RANK_COLUMNS).in('status', ['OPEN', 'MATCHED']).eq('visibility', 'LISTED')
    if (filters.involvement === 'mine') return q.in('id', [...involved])
    // まだ申し出ていない: 取り下げたものは、もう一度申し出られるので残す
    const done = filters.involvement === 'notOffered' ? mine.filter((o) => o.status !== 'WITHDRAWN').map((o) => o.case_id) : []
    return done.length > 0 ? q.not('id', 'in', `(${done.join(',')})`) : q
  }
  if (filters.involvement === 'mine' && involved.size === 0) return { items: [], lockedCount: 0, hasMore: false, nextOffset: 0 }

  let lockedCount = 0
  const seesSensitive = opensSensitive(rf.face, requireMfa)
  if (rf.face.kind === 'ORGANIZATION' && !seesSensitive) {
    const { data, error } = await listed().or('is_sensitive.eq.true,is_minor.eq.true').limit(FIND_RANK_LIMIT)
    if (error) throw error
    lockedCount = split(data).lockedCount
  }
  const none = { items: [], lockedCount, hasMore: false, nextOffset: 0 }

  let q = listed()
  if (!seesSensitive) q = q.eq('is_sensitive', false).eq('is_minor', false)
  // 地域: 選んだときだけ活動地域の相談に絞る(全国の団体・活動地域のない顔は絞らない)
  if (filters.localOnly && !rf.nationwide && rf.regionCodes.length > 0) q = q.in('region_code', rf.regionCodes)
  if (rf.face.kind === 'INDIVIDUAL') q = q.in('subject_type', ['COMPANY', 'COMMUNITY'])
  if (filters.subject) {
    if (rf.face.kind === 'INDIVIDUAL' && filters.subject === 'PERSON') return none
    q = q.eq('subject_type', filters.subject)
  }
  // 大項目: その種類の、その大項目の選択肢のどれかが分類に使う指標(intake_qna.indicators。届けるときに AI が選んだもの)に入っている
  if (filters.category !== null) {
    const subjects: AreaSubject[] = filters.subject ? [filters.subject] : ['PERSON', 'COMPANY', 'COMMUNITY']
    const codes = [...new Set(subjects.flatMap((sub) => optionsFor(sub).filter((o) => o.category === filters.category).map((o) => o.id)))]
    if (codes.length === 0) return none
    q = q.or(codes.map((code) => `intake_qna->indicators.cs.["${code}"]`).join(','))
  }
  const { data: light, error } = await q.order('created_at', { ascending: true }).order('id', { ascending: true }).limit(FIND_RANK_LIMIT)
  if (error) throw error
  const face = { areas: rf.areas, regionCodes: rf.regionCodes, nationwide: rf.nationwide }
  const ranked = rankCases(split(light).open.map((r) => ({
    id: r.id,
    subjectType: r.subject_type,
    indicatorCodes: Array.isArray(r.indicators) ? r.indicators.filter((x): x is string => typeof x === 'string') : [],
    regionCode: r.region_code,
    createdAt: r.created_at,
  })), face)
  const page = ranked.slice(offset, offset + FIND_PAGE_SIZE)
  if (page.length === 0) return { ...none, nextOffset: offset }
  const { data, error: fErr } = await supabaseAdmin.from('cases').select(CASE_COLUMNS).in('id', page.map((c) => c.id))
  if (fErr) throw fErr
  const byId = new Map(((data ?? []) as CaseRow[]).map((r) => [r.id, r]))
  const rows = page.flatMap((c) => byId.get(c.id) ?? [])
  // 札に出す理由。全国の団体はどの相談も地域が合うので、地域の理由は出さない
  const matchById = new Map(page.map((c) => {
    const m = caseMatch(c, face)
    return [c.id, { area: m.area, region: m.region && !rf.nationwide }]
  }))
  // 読み直すあいだに機微になった・退会した相談は、行ごと落とす
  const items = (await decorate(rows, rf, Date.now())).filter((i) => !i.locked && !i.consulteeWithdrawn).map((i) => ({ ...i, match: matchById.get(i.id) ?? null }))
  return { items, lockedCount, hasMore: offset + page.length < ranked.length, nextOffset: offset + page.length }
}

// 自分の顔で関わっている相談(申し出中・選ばれた・招かれた)。受付が終わったものも含む
export async function involvedCases(rf: ResolvedFace): Promise<SupportCaseItem[]> {
  let q = supabaseAdmin.from('offers').select('case_id').in('status', ['PENDING', 'INVITED', 'ACCEPTED'])
  q = rf.face.kind === 'INDIVIDUAL' ? q.eq('supporter_kind', 'INDIVIDUAL').eq('supporter_user_id', rf.face.userId) : q.eq('supporter_organization_id', rf.face.organizationId)
  const { data: offers, error } = await q.limit(200)
  if (error) throw error
  const ids = [...new Set((offers ?? []).map((o) => o.case_id as string))]
  if (ids.length === 0) return []
  const { data, error: cErr } = await supabaseAdmin.from('cases').select(CASE_COLUMNS).in('id', ids).order('updated_at', { ascending: false })
  if (cErr) throw cErr
  const items = await decorate((data ?? []) as CaseRow[], rf, Date.now())
  // やりとりを読めるのは選ばれた(ACCEPTED)支え手だけ(caseAccess.ts と同じ)。申し出中・招かれただけの相談と、相談者が退会した相談には付けない
  const readable = items.filter((i) => !i.locked && !i.consulteeWithdrawn && i.myOfferStatus === 'ACCEPTED').map((i) => i.id)
  const [last, waits] = await Promise.all([lastMessagesFor(readable), openReplyWaits(readable)])
  const now = new Date()
  const waitOf = (caseId: string) => {
    const wait = waits.find((w) => w.case_id === caseId && (rf.face.kind === 'INDIVIDUAL'
      ? w.supporter_kind === 'INDIVIDUAL' && w.supporter_user_id === rf.face.userId
      : w.supporter_kind === 'ORGANIZATION' && w.supporter_organization_id === rf.face.organizationId))
    return wait ? { since: wait.waiting_since, overdue: isReplyOverdue(wait.waiting_since, now) } : null
  }
  return items.map((i) => (readable.includes(i.id) ? { ...i, lastMessage: last.get(i.id) ?? null, replyWait: waitOf(i.id) } : { ...i, lastMessage: null, replyWait: null }))
}

// 相談を 1 件開く。caseRow(本文などの入った行)を返すのは、中身を見せてよいときだけ。
// 2段階認証がまだの相談と、相談者が退会した相談では null なので、これを通す API(詳細・申し出・声かけ・提案など)は中身を返せない
export async function loadSupportCase(rf: ResolvedFace, caseId: string) {
  const { data, error } = await supabaseAdmin.from('cases').select(CASE_COLUMNS).eq('id', caseId).maybeSingle<CaseRow>()
  if (error) throw error
  if (!data) return null
  const [item] = await decorate([data], rf, Date.now())
  if (!item || item.locked || item.consulteeWithdrawn) return item ? { item, caseRow: null, mine: null } : null
  const { data: offers } = await supabaseAdmin
    .from('offers')
    .select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status, accepted_order, message, invited_by_offer_id, created_at')
    .eq('case_id', caseId)
  const mine = myOffer((offers ?? []) as OfferRow[], rf) ?? null
  return { item, caseRow: data, mine }
}
