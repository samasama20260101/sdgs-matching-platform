// コーディネーターの集計(純粋関数、#212)。困りごとのヒートマップ・件数・CSV は、すべてここを通した数だけを出す。
// 個人が特定されないように 5 件に満たない数は伏せる(プライバシーポリシーの改定案)。画面で隠すのでなく、API から出す前に伏せる。
//   - 合計から引き算をすると、伏せた数の合計が分かる。それが 5 件に満たないときは、残りのうち最も小さい数も伏せる
//   - 0 件も伏せる(0 と 1〜4 を分けると、増えたときに 1 件目だと分かる)
import { AREA_GOALS, caseAreaGoals, type AreaSubject } from './supportAreas'

export const MIN_COUNT = 5
// null = 伏せた数。5 件に満たない数と、引き算で分かるのを防ぐために伏せた数の両方。画面と CSV では「非表示」と出す
export type SafeCount = number | null

export function safeCount(n: number): SafeCount {
  return n < MIN_COUNT ? null : n
}

// 足すと合計になる数の並びを伏せる。合計もいっしょに出すときに使う。
// 合計から見えている数を引くと、伏せた数の合計が分かる。それが 5 件に満たないあいだは、残りのうち最も小さい数も伏せる
export function safeParts(parts: readonly number[]): SafeCount[] {
  const safe = parts.map(safeCount)
  if (!safe.includes(null)) return safe
  const hiddenSum = () => parts.reduce((sum, n, i) => (safe[i] === null ? sum + n : sum), 0)
  while (hiddenSum() < MIN_COUNT && safe.some((v) => v !== null)) {
    const smallest = Math.min(...safe.filter((v): v is number => v !== null))
    safe[safe.indexOf(smallest)] = null
  }
  return safe
}

export const STATS_PERIODS = ['month', 'quarter', 'year'] as const
export type StatsPeriod = (typeof STATS_PERIODS)[number]
const PERIOD_MONTHS: Record<StatsPeriod, number> = { month: 1, quarter: 3, year: 12 }

// 期間の始まり(日本時間の月の初め)。今月 = 今月 1 日から / 3 か月 = 今月を入れて 3 か月 / 1 年 = 今月を入れて 12 か月
export function periodStart(period: StatsPeriod, today: string): { day: string; iso: string } {
  const [y, m] = today.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - PERIOD_MONTHS[period], 1)).toISOString().slice(0, 10)
  return { day, iso: new Date(`${day}T00:00:00+09:00`).toISOString() }
}

export type StatsCase = {
  subjectType: string
  indicatorCodes: readonly string[]
  regionCode: string | null
  municipalityCode: string | null
  municipalityParentCode: string | null
  status: string
  // 今ある申し出(申し出中・選ばれた)があるか
  hasOffer: boolean
}

export const STATS_STATES = ['waiting', 'offered', 'supporting', 'resolved', 'closed'] as const
export type StatsState = (typeof STATS_STATES)[number]

// 取り消した相談は数えない
export function statsState(c: Pick<StatsCase, 'status' | 'hasOffer'>): StatsState | null {
  switch (c.status) {
    case 'OPEN': return c.hasOffer ? 'offered' : 'waiting'
    case 'MATCHED': return 'supporting'
    case 'RESOLVED': return 'resolved'
    case 'CLOSED': return 'closed'
    default: return null
  }
}

export type StatsSummary = { total: SafeCount } & Record<StatsState, SafeCount>

export function summarize(cases: readonly StatsCase[]): StatsSummary {
  const raw = STATS_STATES.map((s) => cases.filter((c) => statsState(c) === s).length)
  const [waiting, offered, supporting, resolved, closed] = safeParts(raw)
  return { total: safeCount(raw.reduce((a, b) => a + b, 0)), waiting, offered, supporting, resolved, closed }
}

// ---------------------------------------------------------------------------
// ヒートマップの列
// ---------------------------------------------------------------------------
// 全国を見るときの 8 つの地方(総務省の統計などで使われる分け方)
export const JP_BLOCKS: readonly { key: string; prefectures: readonly number[] }[] = [
  { key: 'hokkaido', prefectures: [1] },
  { key: 'tohoku', prefectures: [2, 3, 4, 5, 6, 7] },
  { key: 'kanto', prefectures: [8, 9, 10, 11, 12, 13, 14] },
  { key: 'chubu', prefectures: [15, 16, 17, 18, 19, 20, 21, 22, 23] },
  { key: 'kinki', prefectures: [24, 25, 26, 27, 28, 29, 30] },
  { key: 'chugoku', prefectures: [31, 32, 33, 34, 35] },
  { key: 'shikoku', prefectures: [36, 37, 38, 39] },
  { key: 'kyushu', prefectures: [40, 41, 42, 43, 44, 45, 46, 47] },
]

// 列。exclusive = 列どうしが重ならない(地方・都道府県)。市区町村の 3 列は 市 ⊂ 県 ⊂ 全国 と重なる
export type StatsColumn = { key: string; includes: (c: StatsCase) => boolean }
export type StatsLayout = { columns: StatsColumn[]; exclusive: boolean }

export function blockColumns(): StatsLayout {
  return {
    exclusive: true,
    columns: JP_BLOCKS.map((b) => {
      const codes = new Set(b.prefectures.map((n) => `JP-${String(n).padStart(2, '0')}`))
      return { key: b.key, includes: (c) => c.regionCode !== null && codes.has(c.regionCode) }
    }),
  }
}

export function prefectureColumns(regionCodes: readonly string[]): StatsLayout {
  return { exclusive: true, columns: regionCodes.map((code) => ({ key: code, includes: (c) => c.regionCode === code })) }
}

export function municipalityColumns(municipalityCode: string, prefectureCode: string): StatsLayout {
  return {
    exclusive: false,
    columns: [
      { key: 'own', includes: (c) => c.municipalityCode === municipalityCode || c.municipalityParentCode === municipalityCode },
      { key: prefectureCode, includes: (c) => c.regionCode === prefectureCode },
      { key: 'nation', includes: () => true },
    ],
  }
}

// ---------------------------------------------------------------------------
// 社会課題 × 地域
// ---------------------------------------------------------------------------
// percent = その地域に届いた相談のうち、その社会課題が付いた相談の割合(整数)
export type HeatCell = { count: SafeCount; percent: number | null }
export type HeatRow = { goal: number; cells: HeatCell[]; nation: HeatCell }

const percentOf = (count: SafeCount, total: number): number | null => (count === null || total < MIN_COUNT ? null : Math.round((count * 100) / total))

function countRow(cases: readonly StatsCase[], goalsOf: Map<StatsCase, number[]>, goal: number, layout: StatsLayout): { cells: SafeCount[]; nation: SafeCount } {
  const hit = cases.filter((c) => goalsOf.get(c)?.includes(goal))
  const raw = layout.columns.map((col) => hit.filter(col.includes).length)
  if (layout.exclusive) {
    // 全国の数もいっしょに出すので、どの列にも入らない相談(地域の記載がない・担当の外)も 1 つの部分として伏せ方を決める
    const rest = hit.length - raw.reduce((a, b) => a + b, 0)
    const safe = safeParts([...raw, ...(rest > 0 ? [rest] : [])])
    return { cells: safe.slice(0, raw.length), nation: safeCount(hit.length) }
  }
  // 重なる列(市 ⊂ 県 ⊂ 全国)は、内側との差が 5 件に満たなければ外側を伏せる(引き算で少ない数が分かるため)
  let inner = 0
  const cells = raw.map((n) => {
    if (n < MIN_COUNT) return null
    const gap = n - inner
    if (gap > 0 && gap < MIN_COUNT) return null
    inner = n
    return n
  })
  return { cells, nation: cells[cells.length - 1] ?? null }
}

export function heatmap(cases: readonly StatsCase[], subject: AreaSubject, layout: StatsLayout): HeatRow[] {
  const own = cases.filter((c) => c.subjectType === subject && statsState(c) !== null)
  const goalsOf = new Map(own.map((c) => [c, caseAreaGoals(subject, c.indicatorCodes)]))
  const totals = layout.columns.map((col) => own.filter(col.includes).length)
  return AREA_GOALS[subject].map((goal) => {
    const row = countRow(own, goalsOf, goal, layout)
    return {
      goal,
      cells: row.cells.map((count, i) => ({ count, percent: percentOf(count, totals[i]) })),
      nation: { count: row.nation, percent: percentOf(row.nation, own.length) },
    }
  })
}

// ヒートマップの濃さ(1〜4、0 = 伏せた数・割合なし)。件数と割合で区切りを変える
export const HEAT_STEPS = { count: [10, 20, 30], ratio: [10, 18, 25] } as const
export type HeatMode = keyof typeof HEAT_STEPS

export function heatLevel(cell: HeatCell, mode: HeatMode): 0 | 1 | 2 | 3 | 4 {
  const value = mode === 'count' ? cell.count : cell.percent
  if (value === null) return 0
  const over = HEAT_STEPS[mode].filter((s) => value >= s).length
  return (over + 1) as 1 | 2 | 3 | 4
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
export type CsvRow = { column: string; subject: AreaSubject; goal: number; cases: SafeCount; offered: SafeCount; resolved: SafeCount }

// 申し出があった相談・解決した相談は届いた相談の一部なので、差が 5 件に満たないときも伏せる
function safeSubset(part: number, whole: SafeCount): SafeCount {
  if (whole === null || part < MIN_COUNT) return null
  const gap = whole - part
  return gap > 0 && gap < MIN_COUNT ? null : part
}

export function csvRows(cases: readonly StatsCase[], subjects: readonly AreaSubject[], layout: StatsLayout): CsvRow[] {
  return subjects.flatMap((subject) => {
    const own = cases.filter((c) => c.subjectType === subject && statsState(c) !== null)
    const goalsOf = new Map(own.map((c) => [c, caseAreaGoals(subject, c.indicatorCodes)]))
    const rows = AREA_GOALS[subject].map((goal) => ({ goal, row: countRow(own, goalsOf, goal, layout) }))
    return layout.columns.flatMap((col, i) => rows.map(({ goal, row }) => {
      const hit = own.filter((c) => col.includes(c) && goalsOf.get(c)?.includes(goal))
      const whole = row.cells[i]
      const resolved = hit.filter((c) => c.status === 'RESOLVED').length
      const offered = hit.filter((c) => c.hasOffer || c.status === 'MATCHED' || c.status === 'RESOLVED').length
      const safeOffered = safeSubset(offered, whole)
      const gap = offered - resolved
      const safeResolved = safeSubset(resolved, whole)
      return { column: col.key, subject, goal, cases: whole, offered: safeOffered, resolved: safeOffered !== null && gap > 0 && gap < MIN_COUNT ? null : safeResolved }
    }))
  })
}

// 表計算ソフトで式として動く文字で始まる値は、先頭に ' を付ける
export function csvField(value: string | number): string {
  const s = typeof value === 'number' ? String(value) : /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

// Excel で文字化けしないように BOM を付け、改行は CRLF
export function toCsv(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  return `﻿${[header, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n')}\r\n`
}
