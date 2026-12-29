// コーディネーターの決まり(純粋関数、#212)。
// コーディネーターは、24 時間たっても支え手からの申し出がない相談を、支援団体につなぐ役割。市区町村と中間支援団体がなる。
//   - 使えるのは、運営が確認した契約(ACTIVE)の期間のあいだだけ(2026-12-22 代表。面談の審査はしない)
//   - 見られる相談の範囲は承認済みの支援団体と同じ。担当は一覧の並び・切り替え・朝のメールに使い、見える範囲は狭めない
//   - 運営が止めた団体(SUSPENDED)は、契約があっても使えない
import { caseAreaGoals, areaKey, isAreaSubject } from './supportAreas'
import { matchTier, type CaseMatch, type RankCase } from './caseRanking'

export const COORDINATOR_ORG_TYPES = ['MUNICIPALITY', 'INTERMEDIARY'] as const
export type CoordinatorOrgType = (typeof COORDINATOR_ORG_TYPES)[number]

export const COORDINATOR_KIND_JA: Record<CoordinatorOrgType, string> = { MUNICIPALITY: '市区町村', INTERMEDIARY: '中間支援団体' }

// 登録した団体の種類(org_type)から、コーディネーターとしてどちらになるか。なれない種類は null。
// 支え手の申し込みの選択肢には中間支援団体がない(orgKind.ts の 6 つ)ので、NPO/NGO・公的機関・その他で登録した団体を中間支援団体として受ける。
// 本当に中間支援団体かは、運営が契約の前に確かめる
const AS_INTERMEDIARY = new Set(['INTERMEDIARY', 'NPO', 'NGO', 'OTHER_PUBLIC', 'OTHER'])
export function coordinatorKind(orgType: string | null | undefined): CoordinatorOrgType | null {
  if (orgType === 'MUNICIPALITY') return 'MUNICIPALITY'
  return orgType && AS_INTERMEDIARY.has(orgType) ? 'INTERMEDIARY' : null
}

export const CONTRACT_PLANS = ['TRIAL', 'ANNUAL'] as const
export type ContractPlan = (typeof CONTRACT_PLANS)[number]
export type ContractStatus = 'REQUESTED' | 'ACTIVE' | 'ENDED' | 'DECLINED'
// 日付は日本時間の暦の日(YYYY-MM-DD)
export type ContractSpan = { status: string; startsOn: string | null; endsOn: string | null }
// 運営が契約を終えた理由(満了・都合・違反)。違反で解除した団体だけは、続きも認めない(支え手向け利用規約 第7条6項・約款の案 第13条)
export const END_REASONS = ['EXPIRED', 'CONVENIENCE', 'VIOLATION'] as const
export type EndReason = (typeof END_REASONS)[number]
// endReason・closedOn(終えた日)を読み忘れると、違反で解除した団体や、契約を使ったことのない団体に続きを認めてしまうので、省けない型にする
export type ContractPeriod = ContractSpan & { endReason: string | null; closedOn: string | null }

// 今日使える契約か。終了日の当日までは使える
export function isContractActive(c: ContractSpan, today: string): boolean {
  return c.status === 'ACTIVE' && c.startsOn !== null && c.endsOn !== null && c.startsOn <= today && today <= c.endsOn
}

// 前に使えた契約が終わっているか(期間が過ぎた・途中で終えた)。始まる前の契約は入らない
export function isContractOver(c: ContractSpan, today: string): boolean {
  if (c.startsOn === null || c.endsOn === null || c.startsOn > today) return false
  return c.status === 'ENDED' || (c.status === 'ACTIVE' && c.endsOn < today)
}

// 始まる前に終えた契約か。使えたことがないので、終わった契約の続き・終了からの日数には数えない
export const endedBeforeStart = (c: ContractSpan & { closedOn: string | null }): boolean => c.status === 'ENDED' && c.closedOn !== null && c.startsOn !== null && c.startsOn > c.closedOn

// 運営が確認した、まだ始まっていない契約の開始日(いちばん早いもの)
export function upcomingStart(contracts: readonly ContractSpan[], today: string): string | null {
  return contracts.flatMap((c) => (c.status === 'ACTIVE' && c.startsOn !== null && c.startsOn > today ? [c.startsOn] : [])).sort()[0] ?? null
}

export type SupportStanding = {
  // 支援団体として相談を見て申し出られる(審査で承認済み、または有効な契約がある)
  canSupport: boolean
  // コーディネーターの画面を使える(有効な契約がある)
  isCoordinator: boolean
  // 契約が終わった団体。支援中の相談と、引き継ぎ前の代理の相談だけは、最後まで開ける(違反で解除した団体は入らない)
  keepsOngoing: boolean
}

// 終わった契約の続きを認めるか。いちばんあとに終わった契約で決める(違反のあとに結び直した契約が満了したときは、続けられる)。
// 始まる前に満了・都合で終えた契約は数えない。違反で終えたものは、開始日も終了日も終えた日になっている(DB の end_coordinator_contract)ので数える。DB の offer_is_active(migrations/v2_51)も同じ決まりで、単体テストが突き合わせる
function continuesAfterEnd(contracts: readonly ContractPeriod[], today: string): boolean {
  const violated = (c: ContractPeriod) => c.status === 'ENDED' && c.endReason === 'VIOLATION'
  const [latest] = contracts.filter((c) => isContractOver(c, today) && !endedBeforeStart(c)).sort((a, b) => (b.endsOn ?? '').localeCompare(a.endsOn ?? '') || Number(violated(b)) - Number(violated(a)))
  return latest !== undefined && !violated(latest)
}

export function supportStanding(vettingStatus: string, contracts: readonly ContractPeriod[], today: string): SupportStanding {
  if (vettingStatus === 'SUSPENDED') return { canSupport: false, isCoordinator: false, keepsOngoing: false }
  const active = contracts.some((c) => isContractActive(c, today))
  return {
    canSupport: vettingStatus === 'APPROVED' || active,
    isCoordinator: active,
    keepsOngoing: continuesAfterEnd(contracts, today),
  }
}

// 契約の終了日の初期値。開始日から数えて months か月後の前の日(1/8 から 6 か月なら 7/7)。
// 月末で同じ日がない月は、その月の末日まで(8/31 から 6 か月なら 2/28)
// 契約の料金(DB の coordinator_plans.fee_yen)は税別で持つ。画面には、申し込みでも契約のページでも税込で出す(請求額と同じ数字にする)
const TAX_PERCENT = 10
export function feeWithTax(feeYen: number): number {
  return Math.floor((feeYen * (100 + TAX_PERCENT)) / 100)
}

export function contractEndsOn(startsOn: string, months: number): string {
  const [y, m, d] = startsOn.split('-').map(Number)
  const monthIndex = m - 1 + months
  const lastDay = new Date(Date.UTC(y, monthIndex + 1, 0)).getUTCDate()
  const end = d > lastDay ? new Date(Date.UTC(y, monthIndex, lastDay)) : new Date(Date.UTC(y, monthIndex, d - 1))
  return end.toISOString().slice(0, 10)
}

// お試しは 1 団体に 1 回・6 か月まで。途中で終えたお試しも 1 回と数え、見送った申し込みは数えない。
// startsOn・endsOn は、期間がまだ決まっていない申し込みでは null。exceptId はいま直している契約
export const TRIAL_MONTHS = 6
export type TrialBlocker = 'USED' | 'TOO_LONG'
export function trialBlocker(contracts: readonly { id: string; plan: string; status: string }[], next: { startsOn: string | null; endsOn: string | null; exceptId?: string }): TrialBlocker | null {
  if (contracts.some((c) => c.plan === 'TRIAL' && c.status !== 'DECLINED' && c.id !== next.exceptId)) return 'USED'
  return next.startsOn && next.endsOn && next.endsOn > contractEndsOn(next.startsOn, TRIAL_MONTHS) ? 'TOO_LONG' : null
}

// 契約の終わりが近いことを、窓口のメールに知らせるのは、終了日の 90 日前から(約款の案 第13条)
export const END_NOTICE_DAYS = 90
// 引き継ぎ前の代理の相談を、運営の画面で確かめてもらうのは、契約の終了から 90 日
export const PROXY_LEFTOVER_DAYS = 90

// ---------------------------------------------------------------------------
// 担当
// ---------------------------------------------------------------------------
export type Assignment = {
  // 地域を限らない
  nationwide: boolean
  regionCodes: readonly string[]
  // 市区町村の担当。政令市は区の相談も入る
  municipalityCode: string | null
  // "PERSON:4" の形。空なら社会課題を限らない
  issueAreas: readonly string[]
}

export type AssignableCase = Pick<RankCase, 'subjectType' | 'indicatorCodes' | 'regionCode'> & {
  municipalityCode: string | null
  // 政令市の区なら、その市のコード
  municipalityParentCode: string | null
}

// 担当の地域・担当の社会課題のそれぞれに当てはまるか。
// 全国が担当の団体はどの相談も地域が合うが、それだけでは担当とは言えないので region に数えない
export function assignmentMatch(c: AssignableCase, a: Assignment): CaseMatch {
  const subject = c.subjectType
  const area = isAreaSubject(subject) && caseAreaGoals(subject, c.indicatorCodes).some((g) => a.issueAreas.includes(areaKey(subject, g)))
  const region = a.municipalityCode !== null
    ? c.municipalityCode === a.municipalityCode || c.municipalityParentCode === a.municipalityCode
    : !a.nationwide && c.regionCode !== null && a.regionCodes.includes(c.regionCode)
  return { area, region }
}

// 担当の相談か: 地域か社会課題のどちらかに当てはまる。全国で社会課題を選んでいない担当は、すべての相談
export function isAssigned(m: CaseMatch, a: Assignment): boolean {
  return m.area || m.region || (a.nationwide && a.issueAreas.length === 0)
}

export const COORDINATOR_SCOPES = ['mine', 'region', 'area', 'all'] as const
export type CoordinatorScope = (typeof COORDINATOR_SCOPES)[number]

export function inScope(m: CaseMatch, a: Assignment, scope: CoordinatorScope): boolean {
  if (scope === 'all') return true
  if (scope === 'region') return m.region
  if (scope === 'area') return m.area
  return isAssigned(m, a)
}

export type ScopeCounts = Record<CoordinatorScope, number>

export function scopeCounts(matches: readonly CaseMatch[], a: Assignment): ScopeCounts {
  const counts: ScopeCounts = { mine: 0, region: 0, area: 0, all: 0 }
  for (const m of matches) for (const s of COORDINATOR_SCOPES) if (inScope(m, a, s)) counts[s] += 1
  return counts
}

// 並び: 両方 → 社会課題だけ → 地域だけ → どちらも合わない。同じ段は待っている時間が長い順(#211 と同じ)
export function rankAssigned<T extends { id: string; createdAt: string; match: CaseMatch }>(cases: readonly T[]): T[] {
  return [...cases].sort((x, y) =>
    matchTier(x.match) - matchTier(y.match) || x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id))
}

// 朝のメールの内訳: 担当の地域・担当の社会課題・両方(両方は前の 2 つにも含む)
export type MailCounts = { total: number; region: number; area: number; both: number }

export function mailCounts(matches: readonly CaseMatch[], a: Assignment): MailCounts {
  const mine = matches.filter((m) => isAssigned(m, a))
  return {
    total: mine.length,
    region: mine.filter((m) => m.region).length,
    area: mine.filter((m) => m.area).length,
    both: mine.filter((m) => m.region && m.area).length,
  }
}

// ---------------------------------------------------------------------------
// 担当の入力
// ---------------------------------------------------------------------------
export type AssignmentInput = { nationwide: boolean; regionCodes: string[]; municipalityCode: string | null; issueAreas: string[] }
export type AssignmentError = 'MUNICIPALITY_REQUIRED' | 'EMPTY'

// 市区町村は自分の市区町村だけで、社会課題は選ばない。中間支援団体は地域・社会課題のどちらか 1 つ以上(全国も選べる)
export function normalizeAssignment(orgType: CoordinatorOrgType, input: AssignmentInput): { ok: true; value: AssignmentInput } | { ok: false; reason: AssignmentError } {
  if (orgType === 'MUNICIPALITY') {
    if (!input.municipalityCode) return { ok: false, reason: 'MUNICIPALITY_REQUIRED' }
    return { ok: true, value: { nationwide: false, regionCodes: [], municipalityCode: input.municipalityCode, issueAreas: [] } }
  }
  const regionCodes = input.nationwide ? [] : [...new Set(input.regionCodes)]
  if (!input.nationwide && regionCodes.length === 0 && input.issueAreas.length === 0) return { ok: false, reason: 'EMPTY' }
  return { ok: true, value: { nationwide: input.nationwide, regionCodes, municipalityCode: null, issueAreas: input.issueAreas } }
}
