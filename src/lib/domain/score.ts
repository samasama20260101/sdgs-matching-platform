import { THANKS_WORDS } from './offers'

// 社会貢献の記録の見せ方(11/12 定例で決定。引き続き考えることの 3)。
// 画面では指標ごとに次の4つを並べる(代表の案では z・n・m・0 と書いていたもの。画面では記号を使わない)。
//   起こりうる最大       その課題が世界で最大限に広がったときの数(個人の課題なら世界の人口)          … z
//   いま困っている人     今の世界でその課題を抱えている人(国連などの公表値。worldCounts.generated.ts) … n
//   明日もsamasama で解決 明日もsamasama を通して解決した相談の数(人口は掛けない)                     … m
//   目標                 ゼロ(その課題が世界からなくなった状態)                                       … 0
// 個人の記録は、関わった解決した相談の数をいちばん大きく出し、指標ごとの数と「ありがとう」の数を別に見せる。
// 11/5 の「指標の数 × 人口」のスコアは見せない(DB の contributions.points は残るが、画面では使わない)。
// 指標は運営が確定したものだけを数える。相談したこと・申し出の数・返信の速さは数えない。
// 複数の団体・人で解決した相談は、世界全体の数では1回だけ数え、関わった人にはそれぞれ1件の参加として残る。

// HELPED = 手伝いの募集に参加した(団体が確定した。#242)。解決した相談の数にも、指標の数にも足さない(支え手向け利用規約 第6条2項・3項)
export type ContributionKind = 'RESOLVED' | 'THANKS' | 'CORRECTION' | 'HELPED'

export type ContributionRow = {
  kind: ContributionKind
  indicator_codes: string[]
  case_id: string | null
  // 手伝いの記録(HELPED)と、その取り消し(CORRECTION)が指す応募
  recruitment_application_id?: string | null
  created_at: string
}

export type RecordSummary = {
  resolvedCases: number                 // 関わった、解決した相談の数
  thanks: number                        // ありがとうの数(m には足さない)
  byIndicator: Record<string, number>   // 指標ごとの、関わった相談の数
  growth: { month: number; year: number } // この30日・この365日に解決した相談の数
}

const DAY_MS = 24 * 60 * 60 * 1000

// 相談ごとの、最新の行(解決・訂正)の指標。解決のときに未確定だった指標を、あとで運営が確定・入れ替えると訂正の行に入る。rows は新しい順
export function latestCodes(rows: readonly ContributionRow[]): Map<string, string[]> {
  const codes = new Map<string, string[]>()
  for (const r of rows) if (r.kind !== 'THANKS' && r.case_id && !codes.has(r.case_id)) codes.set(r.case_id, r.indicator_codes)
  return codes
}

// rows は新しい順に渡す(API は created_at の降順で読む)。指標の内訳は、相談ごとに最新の行の指標で数える
export function summarizeContributions(rows: ContributionRow[], now: Date): RecordSummary {
  const summary: RecordSummary = { resolvedCases: 0, thanks: 0, byIndicator: {}, growth: { month: 0, year: 0 } }
  const resolvedAt = new Map<string, number>()
  for (const row of rows) {
    if (row.kind === 'THANKS') {
      summary.thanks += 1
      continue
    }
    if (!row.case_id) continue
    if (row.kind === 'RESOLVED') resolvedAt.set(row.case_id, Date.parse(row.created_at))
  }
  for (const [caseId, codes] of latestCodes(rows)) {
    if (!resolvedAt.has(caseId)) continue
    for (const code of new Set(codes)) summary.byIndicator[code] = (summary.byIndicator[code] ?? 0) + 1
  }
  summary.resolvedCases = resolvedAt.size
  summary.growth = growthSince([...resolvedAt.values()], now)
  return summary
}

// 手伝いの記録の行。運営が取り消した(同じ応募に CORRECTION の行がある)ものは除く
export function helpedRows<T extends Pick<ContributionRow, 'kind' | 'recruitment_application_id'>>(rows: readonly T[]): T[] {
  const revoked = new Set(rows.filter((r) => r.kind === 'CORRECTION').map((r) => r.recruitment_application_id))
  return rows.filter((r) => r.kind === 'HELPED' && !revoked.has(r.recruitment_application_id))
}

// 解決した時刻の並びから、この30日・この365日に増えた数を数える(時刻が読めないものは数えない)
export function growthSince(resolvedTimes: number[], now: Date): { month: number; year: number } {
  const t = now.getTime()
  let month = 0
  let year = 0
  for (const at of resolvedTimes) {
    if (!Number.isFinite(at) || at > t) continue
    if (t - at <= 30 * DAY_MS) month += 1
    if (t - at <= 365 * DAY_MS) year += 1
  }
  return { month, year }
}

// 明日もsamasama 全体で、その指標が確定した解決済みの相談の数(相談ごとに1回だけ)
export function resolvedForIndicator(rows: { case_id: string; resolved_at: string | null }[], now: Date): { count: number; growth: { month: number; year: number } } {
  const times = new Map<string, number>()
  for (const row of rows) {
    if (times.has(row.case_id)) continue
    times.set(row.case_id, row.resolved_at ? Date.parse(row.resolved_at) : Number.NaN)
  }
  return { count: times.size, growth: growthSince([...times.values()], now) }
}

export function countThanksWords(rows: { kind: string; case_id: string | null; organization_id: string | null }[], badges: { case_id: string; supporter_user_id: string | null; supporter_organization_id: string | null; badge_key: string }[], userId: string): Record<string, number> {
  const keys = new Set(rows.filter((r) => r.kind === 'THANKS' && r.case_id).map((r) => JSON.stringify([r.case_id, r.organization_id])))
  const counts: Record<string, number> = {}
  for (const b of badges) {
    if (!(THANKS_WORDS as readonly string[]).includes(b.badge_key)) continue
    if (!keys.has(JSON.stringify([b.case_id, b.supporter_organization_id]))) continue
    if (!b.supporter_organization_id && b.supporter_user_id !== userId) continue
    counts[b.badge_key] = (counts[b.badge_key] ?? 0) + 1
  }
  return counts
}
