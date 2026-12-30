import 'server-only'

// 手伝いの募集と応募(#242)。API の入口の関門と、返す形をここで決める。
//   - 入口が閉じていれば 403(recruitmentsOpen)。通すのは、自分の応募を見る・取り下げる・参加を取り消す・やりとりを読むことだけ(requireApplicant)。支える側の関門(requireFace)と、公開の一覧に載る団体か(isListedSupporter)を毎回見る。
//     requireFace の organizationApproved は、コーディネーターの契約だけでも true になるので使わない
//   - 見られない物は、理由を分けずに 404 を返す
//   - 団体に返すのは、応募の写し(shared_*)だけ。支え手の登録(supporter_profiles)を読んで返さない(支え手向け利用規約 第5条2項)
//   - 参加が決まった人と団体のやりとりは recruitmentThread.ts だけが読む
//   - 運営に返すのは、募集の中身と、状態ごとの人数だけ。応募の行は読まない(プライバシーポリシー 第10条・第11条1項)
// 写しを読むファイルは scripts/tests/recruitmentReaders.test.ts が固定する
import { NextResponse } from 'next/server'
import { requireActiveAppUser, requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { recruitmentsOpen } from '@/lib/recruitmentsOpen'
import { todayInTokyo } from '@/lib/domain/age'
import { isListedSupporter } from '@/lib/domain/publicSupporter'
import { applicantPhotoShown, applicantShown, recruitmentPhase, takenPlaces, type ApplicationCounts, type ApplicationStatus, type RecruitmentInput, type RecruitmentPhase, type RecruitmentStatus } from '@/lib/domain/recruitment'
import { withFacePhoto } from './individualIdentity'
import { myOrgRole } from './orgAccess'
import { retryDeadlock } from './retryDeadlock'
import { requireFace, supporterConsentResponse } from './supportAuth'
import type { ResolvedFace } from './supportCases'

type Refused = { response: NextResponse }

const STATUS: Record<string, [number, string]> = {
  INVALID: [400, '入力内容を確認してください'],
  RECRUITMENTS_CLOSED: [403, '手伝いの募集は準備中です'],
  PHONE_REQUIRED: [403, '電話番号の確認が必要です'],
  NAME_REQUIRED: [403, '本名の登録が必要です'],
  NOT_LISTED: [403, '承認された支援団体だけが使えます'],
  NOT_ALLOWED: [403, 'この操作はできません'],
  OWN_ORGANIZATION: [403, '所属する団体の募集には応募できません'],
  OWN_APPLICATION: [403, '自分の手伝いは、自分では確定できません'],
  NOT_FOUND: [404, 'Not found'],
  CLOSED: [409, 'この募集は締め切りました'],
  FULL: [409, '定員に達しました'],
  DECIDED: [409, 'この募集への応募は、もう終わっています'],
  CHANGED: [409, 'ほかの操作で状態が変わりました'],
  HAS_APPLICANTS: [409, '応募した人がいるので、人数と締め切り以外は変更できません'],
  BELOW_CONFIRMED: [409, '参加が決まった人数より少なくできません'],
  TALK_CLOSED: [409, 'このやりとりは終了しました'],
  NOT_YET: [409, '手伝いの日になると確定できます'],
  FINISHED: [409, 'この募集は終わりました'],
  RATE_LIMIT: [429, '回数の上限に達しました。時間をおいて、もう一度お試しください'],
}
export function refuse(code: string, more: Record<string, unknown> = {}): NextResponse {
  const [status, error] = STATUS[code] ?? [500, 'サーバーエラーが発生しました']
  return NextResponse.json({ error, code, ...more }, { status })
}

export function serverError(where: string, error: unknown): NextResponse {
  console.error(`[recruitments] ${where}:`, error)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

// ない団体の番号。ない応募の番号でも、同じ関門を通して同じ答えにする
export const NOBODY = '00000000-0000-4000-8000-000000000000'

export const closedResponse = (): NextResponse | null => (recruitmentsOpen() ? null : refuse('RECRUITMENTS_CLOSED'))

// DB の関数の答え。{ error } なら断り、{ ok } なら中身を返す
export async function callRecruitmentRpc<T>(name: string, args: Record<string, unknown>): Promise<{ data: T } | Refused> {
  const { data, error } = await retryDeadlock(() => supabaseAdmin.rpc(name, args))
  if (error) return { response: serverError(name, error) }
  const { error: code, status } = data as { error?: string; status?: string }
  return code ? { response: refuse(code, status === undefined ? {} : { status }) } : { data: data as T }
}

// ---------------------------------------------------------------------------
// 関門
// ---------------------------------------------------------------------------
type Person = { userId: string; rf: ResolvedFace }
// 個人の支え手(募集を探す・見る・応募する)
export async function requirePerson(request: Request): Promise<Person | Refused> {
  const closed = closedResponse()
  if (closed) return { response: closed }
  const auth = await requireFace(request, 'individual')
  if ('response' in auth) return auth
  return auth.rf.face.kind === 'INDIVIDUAL' && auth.rf.face.profileActive ? auth : { response: refuse('NOT_ALLOWED') }
}

// 自分の応募を見る・取り下げる・参加を取り消す人。いつでもできる約束(支え手向け利用規約 第5条4項)なので、規約に同意し直していない人・
// 支え手の登録が止まった人も、入口を閉じたあとも通す。読む行は、必ず本人の応募だけに絞る。
// sending: 団体に文を送る。これは入口が開いているときに、今の規約に同意した人だけができる
export async function requireApplicant(request: Request, sending = false): Promise<{ userId: string } | Refused> {
  const closed = sending ? closedResponse() : null
  if (closed) return { response: closed }
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: !sending })
  if ('response' in auth) return auth
  return sending && !auth.consents.supporter ? { response: supporterConsentResponse() } : { userId: auth.appUser.id }
}

type Member = { userId: string; organizationId: string; owner: boolean }
// 募集する支援団体の、今のメンバー。manage: 管理者だけ。メンバーでない人には、団体があるかどうかも教えない
export async function requireRecruiter(request: Request, organizationId: string, manage = false): Promise<Member | Refused> {
  const closed = closedResponse()
  if (closed) return { response: closed }
  const auth = await requireFace(request, `org:${organizationId}`)
  if ('response' in auth) {
    const { code } = (await auth.response.clone().json()) as { code?: string }
    return code === 'NOT_YOUR_FACE' || code === 'FACE_REQUIRED' ? { response: refuse('NOT_FOUND') } : auth
  }
  const [{ data: org, error }, role] = await Promise.all([
    supabaseAdmin.from('organizations').select('status, vetting_status, application').eq('id', organizationId).maybeSingle(),
    myOrgRole(auth.userId, organizationId),
  ])
  if (error) return { response: serverError('organization', error) }
  if (!org || role === null) return { response: refuse('NOT_FOUND') }
  if (!isListedSupporter(org as { status: string; vetting_status: string; application: unknown })) return { response: refuse('NOT_LISTED') }
  if (manage && role !== 'OWNER') return { response: refuse('NOT_ALLOWED') }
  return { userId: auth.userId, organizationId: organizationId.toLowerCase(), owner: role === 'OWNER' }
}

export async function requireRecruitmentAdmin(request: Request): Promise<{ userId: string } | Refused> {
  const closed = closedResponse()
  if (closed) return { response: closed }
  const auth = await requireAdmin(request)
  return 'response' in auth ? auth : { userId: auth.appUser.id }
}

// ---------------------------------------------------------------------------
// 募集
// ---------------------------------------------------------------------------
const RECRUITMENT_COLUMNS = 'id, organization_id, created_by_user_id, title, body, date_kind, held_on, starts_at, ends_at, capacity, apply_by, region_code, place, remote_ok, payment, insurance, status, cancelled_by, erased_at, created_at'
export type RecruitmentRow = {
  id: string; organization_id: string; created_by_user_id: string | null; title: string; body: string; date_kind: 'DAY' | 'UNTIL'; held_on: string; starts_at: string | null; ends_at: string | null
  capacity: number; apply_by: string; region_code: string | null; place: string | null; remote_ok: boolean; payment: string | null; insurance: 'COVERED' | 'NONE'
  status: RecruitmentStatus; cancelled_by: string | null; erased_at: string | null; created_at: string
}
export type RegionName = { local: string; en: string | null }
export type RecruitmentItem = RecruitmentInput & {
  id: string
  organizationId: string
  organizationName: string
  regionName: RegionName | null
  phase: RecruitmentPhase
  // 参加が決まった人数
  taken: number
  createdAt: string
}

export async function regionNames(codes: readonly (string | null)[]): Promise<Map<string, RegionName>> {
  const unique = [...new Set(codes.filter((c): c is string => c !== null))]
  if (unique.length === 0) return new Map()
  const { data, error } = await supabaseAdmin.from('regions').select('code, name_local, name_en').in('code', unique)
  if (error) throw error
  return new Map((data ?? []).map((r) => [r.code as string, { local: r.name_local as string, en: r.name_en as string | null }]))
}

// 募集ごとの、状態ごとの応募の数。応募の行は読まない
export async function recruitmentCounts(ids: readonly string[]): Promise<Map<string, ApplicationCounts>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabaseAdmin.rpc('recruitment_counts', { p_recruitment_ids: ids })
  if (error) throw error
  return new Map(Object.entries(data as Record<string, ApplicationCounts>))
}

const hour = (time: string | null): string | null => time?.slice(0, 5) ?? null

export async function recruitmentItems(rows: readonly RecruitmentRow[], counts: ReadonlyMap<string, ApplicationCounts>): Promise<(RecruitmentItem & { issueAreas: string[] })[]> {
  if (rows.length === 0) return []
  const [{ data: orgs, error }, regions] = await Promise.all([
    supabaseAdmin.from('organizations').select('id, name, issue_areas').in('id', [...new Set(rows.map((r) => r.organization_id))]),
    regionNames(rows.map((r) => r.region_code)),
  ])
  if (error) throw error
  const byId = new Map((orgs ?? []).map((o) => [o.id as string, o]))
  const today = todayInTokyo()
  return rows.map((r) => {
    const taken = takenPlaces(counts.get(r.id) ?? {})
    return {
      id: r.id, organizationId: r.organization_id, organizationName: (byId.get(r.organization_id)?.name as string | undefined) ?? '',
      title: r.title, body: r.body, dateKind: r.date_kind, heldOn: r.held_on, startsAt: hour(r.starts_at), endsAt: hour(r.ends_at), capacity: r.capacity, applyBy: r.apply_by,
      regionCode: r.region_code, regionName: r.region_code ? regions.get(r.region_code) ?? null : null, place: r.place, remoteOk: r.remote_ok, payment: r.payment, insurance: r.insurance,
      phase: recruitmentPhase({ status: r.status, heldOn: r.held_on, applyBy: r.apply_by, capacity: r.capacity }, taken, today),
      taken, createdAt: r.created_at, issueAreas: (byId.get(r.organization_id)?.issue_areas as string[] | null | undefined) ?? [],
    }
  })
}

// ids の順に返す
export async function loadRecruitments(ids: readonly string[]): Promise<RecruitmentRow[]> {
  if (ids.length === 0) return []
  const { data, error } = await supabaseAdmin.from('recruitments').select(RECRUITMENT_COLUMNS).in('id', [...ids])
  if (error) throw error
  const byId = new Map(((data ?? []) as unknown as RecruitmentRow[]).map((r) => [r.id, r]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

export async function loadRecruitment(id: string): Promise<RecruitmentRow | null> {
  return isUuid(id) ? (await loadRecruitments([id.toLowerCase()]))[0] ?? null : null
}

export async function organizationRecruitments(organizationId: string): Promise<RecruitmentRow[]> {
  const { data, error } = await supabaseAdmin.from('recruitments').select(RECRUITMENT_COLUMNS).eq('organization_id', organizationId).order('held_on', { ascending: false }).order('id').limit(200)
  if (error) throw error
  return (data ?? []) as unknown as RecruitmentRow[]
}

export async function newestRecruitments(offset: number, limit: number): Promise<RecruitmentRow[]> {
  const { data, error } = await supabaseAdmin.from('recruitments').select(RECRUITMENT_COLUMNS).order('created_at', { ascending: false }).order('id').range(offset, offset + limit - 1)
  if (error) throw error
  return (data ?? []) as unknown as RecruitmentRow[]
}

// DB の列の形
export function recruitmentRow(v: RecruitmentInput): Record<string, unknown> {
  return {
    title: v.title, body: v.body, date_kind: v.dateKind, held_on: v.heldOn, starts_at: v.startsAt, ends_at: v.endsAt, capacity: v.capacity, apply_by: v.applyBy,
    region_code: v.regionCode, place: v.place, remote_ok: v.remoteOk, payment: v.payment, insurance: v.insurance,
  }
}

// ---------------------------------------------------------------------------
// 応募
// ---------------------------------------------------------------------------
type CopyColumns = { shared_name: string | null; shared_skill_areas: string[] | null; shared_region_country: string | null; shared_region_code: string | null; shared_remote_ok: boolean | null; shared_note: string | null }
export type ApplicationRow = CopyColumns & {
  id: string; recruitment_id: string; user_id: string; status: ApplicationStatus; cancelled_by: 'PERSON' | 'ORGANIZATION' | 'SYSTEM' | null; applied_at: string; decided_at: string | null
}
const APPLICATION_COLUMNS = 'id, recruitment_id, user_id, status, cancelled_by, applied_at, decided_at, shared_name, shared_skill_areas, shared_region_country, shared_region_code, shared_remote_ok, shared_note'

// 渡した写し。本人が選ばなかった項目は null
export type SharedCopy = { name: string | null; skillAreas: string[] | null; region: { country: string; code: string | null; name: RegionName | null } | null; remoteOk: boolean | null; note: string | null }
export function sharedCopy(a: CopyColumns, regions: ReadonlyMap<string, RegionName>): SharedCopy {
  return {
    name: a.shared_name,
    skillAreas: a.shared_skill_areas,
    region: a.shared_region_country === null ? null : { country: a.shared_region_country, code: a.shared_region_code, name: a.shared_region_code ? regions.get(a.shared_region_code) ?? null : null },
    remoteOk: a.shared_remote_ok,
    note: a.shared_note,
  }
}

export async function myApplications(userId: string): Promise<ApplicationRow[]> {
  const { data, error } = await supabaseAdmin.from('recruitment_applications').select(APPLICATION_COLUMNS).eq('user_id', userId).order('applied_at', { ascending: false }).limit(200)
  if (error) throw error
  return (data ?? []) as unknown as ApplicationRow[]
}

export async function myApplication(userId: string, by: { id: string } | { recruitment_id: string }): Promise<ApplicationRow | null> {
  const [[column, value]] = Object.entries(by)
  const { data, error } = await supabaseAdmin.from('recruitment_applications').select(APPLICATION_COLUMNS).eq('user_id', userId).eq(column, value).maybeSingle()
  if (error) throw error
  return data as unknown as ApplicationRow | null
}

export async function loadApplications(ids: readonly string[]): Promise<ApplicationRow[]> {
  if (ids.length === 0) return []
  const { data, error } = await supabaseAdmin.from('recruitment_applications').select(APPLICATION_COLUMNS).in('id', [...ids])
  if (error) throw error
  return (data ?? []) as unknown as ApplicationRow[]
}

// 応募 1 件と、その募集(やりとりで、だれの応募かを確かめるとき)
export async function loadApplication(id: string): Promise<{ application: ApplicationRow; row: RecruitmentRow } | null> {
  if (!isUuid(id)) return null
  const application = (await loadApplications([id]))[0] ?? null
  const row = application && await loadRecruitment(application.recruitment_id)
  return application && row ? { application, row } : null
}

// 運営が手伝いの記録を取り消した応募(revoke_help_record、v2_46)
export async function revokedHelp(applications: readonly ApplicationRow[]): Promise<Set<string>> {
  const ids = applications.filter((a) => a.status === 'ATTENDED').map((a) => a.id)
  if (ids.length === 0) return new Set()
  const { data, error } = await supabaseAdmin.from('contributions').select('recruitment_application_id').eq('kind', 'CORRECTION').in('recruitment_application_id', ids)
  if (error) throw error
  return new Set((data ?? []).map((c) => c.recruitment_application_id as string))
}

// 団体に見せる応募した人。利用者の id・電話番号・メールは返さない。name が null なのは退会した人
export type Applicant = { id: string; status: ApplicationStatus; cancelledBy: ApplicationRow['cancelled_by']; appliedAt: string; name: string | null; copy: Omit<SharedCopy, 'name'> | null; photo: boolean }
export async function applicantsFor(recruitmentId: string): Promise<Applicant[]> {
  const { data, error } = await supabaseAdmin.from('recruitment_applications').select(APPLICATION_COLUMNS).eq('recruitment_id', recruitmentId).order('applied_at', { ascending: true }).order('id').limit(1000)
  if (error) throw error
  const rows = ((data ?? []) as unknown as ApplicationRow[]).filter((a) => applicantShown({ status: a.status, decidedAt: a.decided_at }) !== 'NONE')
  const [regions, withPhoto] = await Promise.all([
    regionNames(rows.map((a) => a.shared_region_code)),
    withFacePhoto(rows.filter((a) => applicantPhotoShown(a.status)).map((a) => a.user_id)),
  ])
  return rows.map((a) => {
    const { name, ...copy } = sharedCopy(a, regions)
    const all = applicantShown({ status: a.status, decidedAt: a.decided_at }) === 'ALL'
    return { id: a.id, status: a.status, cancelledBy: a.cancelled_by, appliedAt: a.applied_at, name, copy: all ? copy : null, photo: applicantPhotoShown(a.status) && withPhoto.has(a.user_id) }
  })
}
