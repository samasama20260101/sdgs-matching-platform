// コーディネーターの集計(純粋関数、#212)。困りごとのヒートマップ・件数・CSV は、すべてここを通した数だけを出す。
// 個人が特定されないように、画面で隠すのでなく、API から出す前に次の形にする。
//   - 5 件に満たない数は伏せる(プライバシーポリシーの改定案)。0 件も伏せる(0 と 1〜4 を分けると、増えたときに 1 件目だと分かる)
//   - 5 件以上の数は、そのまま出す。期間や地域を切り替えた引き算で少ない数が分かることはあるが、分かるのは地域・社会課題・時期だけで、
//     名前や本文は出ない。5 件ごとの切り捨て(23 → 20)は、増減が見えず報告にも使えないのでやめた(2026-12-22)
//   - 伏せた数からは割合も出さない
import { AREA_GOALS, AREA_SUBJECTS, caseAreaGoals, type AreaSubject } from './supportAreas'

export const MIN_COUNT = 5
// null = 5 件に満たない数。画面と CSV では「5 件未満」と出す
export type SafeCount = number | null

export function safeCount(n: number): SafeCount {
  return n < MIN_COUNT ? null : n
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

// 1 → JP-01
const regionCodeOf = (n: number) => `JP-${String(n).padStart(2, '0')}`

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
  const [waiting, offered, supporting, resolved, closed] = raw.map(safeCount)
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

// 地方の中の都道府県(⑦ 地方の名前から都道府県ごとの表に切り替える)。都道府県が 1 つの地方(北海道)は、分けても同じなので切り替えない
export function blockPrefectures(key: string | null): string[] | null {
  const block = JP_BLOCKS.find((b) => b.key === key)
  return block && block.prefectures.length > 1 ? block.prefectures.map(regionCodeOf) : null
}

export type StatsColumn = { key: string; includes: (c: StatsCase) => boolean }

export function blockColumns(): StatsColumn[] {
  return JP_BLOCKS.map((b) => {
    const codes = new Set(b.prefectures.map(regionCodeOf))
    return { key: b.key, includes: (c) => c.regionCode !== null && codes.has(c.regionCode) }
  })
}

export function prefectureColumns(regionCodes: readonly string[]): StatsColumn[] {
  return regionCodes.map((code) => ({ key: code, includes: (c) => c.regionCode === code }))
}

export function municipalityColumns(municipalityCode: string, prefectureCode: string): StatsColumn[] {
  return [
    { key: 'own', includes: (c) => c.municipalityCode === municipalityCode || c.municipalityParentCode === municipalityCode },
    { key: prefectureCode, includes: (c) => c.regionCode === prefectureCode },
    { key: 'nation', includes: () => true },
  ]
}

// ---------------------------------------------------------------------------
// 社会課題 × 地域
// ---------------------------------------------------------------------------
// percent = その地域に届いた相談のうち、その社会課題が付いた相談の割合(整数)。
// 届いた相談が少ない地域では、1 件の違いで割合が大きく動く。MIN_PERCENT_BASE に満たない地域には出さない
export type HeatCell = { count: SafeCount; percent: number | null }
export type HeatRow = { goal: number; cells: HeatCell[]; nation: HeatCell }

export const MIN_PERCENT_BASE = 20

function heatCell(count: number, total: number): HeatCell {
  const safe = safeCount(count)
  return { count: safe, percent: safe === null || total < MIN_PERCENT_BASE ? null : Math.round((count * 100) / total) }
}

// 相談者の種類ごとの相談と、それぞれに付く社会課題
function bySubject(cases: readonly StatsCase[], subject: AreaSubject) {
  const own = cases.filter((c) => c.subjectType === subject && statsState(c) !== null)
  const goalsOf = new Map(own.map((c) => [c, caseAreaGoals(subject, c.indicatorCodes)]))
  return { own, hits: (goal: number) => own.filter((c) => goalsOf.get(c)?.includes(goal)) }
}

// 列ごとの、届いた相談の件数(社会課題に分ける前)。分けたあとより早く 5 件に届くので、表のいちばん上に出す
export function columnTotals(cases: readonly StatsCase[], subject: AreaSubject, columns: readonly StatsColumn[]): { cells: SafeCount[]; nation: SafeCount } {
  const { own } = bySubject(cases, subject)
  return { cells: columns.map((col) => safeCount(own.filter(col.includes).length)), nation: safeCount(own.length) }
}

export function heatmap(cases: readonly StatsCase[], subject: AreaSubject, columns: readonly StatsColumn[]): HeatRow[] {
  const { own, hits } = bySubject(cases, subject)
  const totals = columns.map((col) => own.filter(col.includes).length)
  return AREA_GOALS[subject].map((goal) => {
    const hit = hits(goal)
    return { goal, cells: columns.map((col, i) => heatCell(hit.filter(col.includes).length, totals[i])), nation: heatCell(hit.length, own.length) }
  })
}

// ヒートマップの濃さ(1〜4、0 = 5 件未満・割合なし)。件数と割合で区切りを変える
export const HEAT_STEPS = { count: [10, 20, 30], ratio: [10, 18, 25] } as const
export type HeatMode = keyof typeof HEAT_STEPS

export function heatLevel(cell: HeatCell, mode: HeatMode): 0 | 1 | 2 | 3 | 4 {
  const value = mode === 'count' ? cell.count : cell.percent
  if (value === null) return 0
  const over = HEAT_STEPS[mode].filter((s) => value >= s).length
  return (over + 1) as 1 | 2 | 3 | 4
}

// ---------------------------------------------------------------------------
// レポート(団体の外にも渡る紙)
// ---------------------------------------------------------------------------
// 画面より 1 段厳しく伏せる: 5 件未満の数に加えて、紙に載せたほかの数との引き算で 5 件未満と分かる数も伏せる(どちらも null = 「—」)。
// 計算が閉じるように、載せる数は入れ子になる分だけにする: 全体 ⊃ 状態別 / 全体 ⊃ 相談者の種類 ⊃ 地域。
// 地域ごとの合計は載せない(種類ごとの合計と両方あると、縦と横の引き算を組み合わせて分かることがある)。割合も載せない

// 重ならない内訳。載せる数を全体から引いた残り(伏せた分と、内訳に入らない分)が 5 件に満たないあいだ、いちばん小さい数から伏せる。
// すべて載せて残りが 0 のときだけは、そのままでよい
export function suppressParts(total: number, parts: readonly number[]): SafeCount[] {
  if (total < MIN_COUNT) return parts.map(() => null)
  const shown = parts.map(safeCount)
  for (;;) {
    const rest = total - shown.reduce<number>((sum, n) => sum + (n ?? 0), 0)
    if (rest >= MIN_COUNT || (rest === 0 && !shown.includes(null))) return shown
    const least = Math.min(...shown.flatMap((n) => (n === null ? [] : [n])))
    shown[shown.indexOf(least)] = null
  }
}

// 入れ子の数(内側から順に。自分の市 ⊂ 同じ都道府県)。隣り合う数の差が 5 件に満たなければ、外側を伏せる。いちばん外の全体は、呼ぶ側が載せる
export function suppressNested(total: number, insideOut: readonly number[]): SafeCount[] {
  let last = -MIN_COUNT
  return insideOut.map((n) => {
    if (n < MIN_COUNT || n - last < MIN_COUNT || total - n < MIN_COUNT) return null
    last = n
    return n
  })
}

// 1 件に複数付く社会課題。全体から引いた数・全体から合計を引いた数が 1〜4 件になるあいだ、伏せる。
// zeroTells: 残りが 0 件だと分かることも避ける(total に、伏せた種類の相談が混ざっているとき)
export function suppressOverlapping(total: number, counts: readonly number[], zeroTells = false): SafeCount[] {
  const few = (n: number) => n < MIN_COUNT && (zeroTells ? n >= 0 : n > 0)
  const shown = counts.map((n) => (total < MIN_COUNT || few(total - n) ? null : safeCount(n)))
  while (few(total - shown.reduce<number>((sum, n) => sum + (n ?? 0), 0)) && shown.some((n) => n !== null)) {
    const least = Math.min(...shown.flatMap((n) => (n === null ? [] : [n])))
    shown[shown.indexOf(least)] = null
  }
  return shown
}

export type StatsReport = {
  total: SafeCount
  states: Record<StatsState, SafeCount>
  // 相談者の種類ごとの件数と、その地域ごとの内訳(cells は columns と同じ順)
  // 社会課題は、載せられる数だけを多い順に。hidden = ほかに載せていない社会課題がある
  subjects: Record<AreaSubject, { total: SafeCount; cells: SafeCount[]; issues: { goal: number; count: number }[]; hidden: boolean }>
}

// cases: 選んだ範囲の相談 / nested: columns が入れ子(内側から順に)。そうでなければ、columns は重ならない
export function reportData(cases: readonly StatsCase[], columns: readonly StatsColumn[], nested: boolean): StatsReport {
  const counted = cases.filter((c) => statsState(c) !== null)
  const states = suppressParts(counted.length, STATS_STATES.map((s) => counted.filter((c) => statsState(c) === s).length))
  const bySubjects = AREA_SUBJECTS.map((subject) => ({ subject, ...bySubject(counted, subject) }))
  const totals = suppressParts(counted.length, bySubjects.map((s) => s.own.length))
  const rest = counted.length - totals.reduce<number>((sum, n) => sum + (n ?? 0), 0)
  return {
    total: safeCount(counted.length),
    states: Object.fromEntries(STATS_STATES.map((s, i) => [s, states[i]])) as StatsReport['states'],
    subjects: Object.fromEntries(bySubjects.map(({ subject, own, hits }, i) => {
      // 種類ごとの件数を伏せたときは、紙から計算できる残り(全体 − 載せた種類の件数)を基準に、内訳を伏せる。
      // 小さい順に伏せるので、伏せた種類のうち 5 件以上あるのは多くて 1 つ。ほかの伏せた種類は、内訳もすべて 5 件未満になる
      const hiddenTotal = totals[i] === null
      const base = totals[i] ?? rest
      const counts = columns.map((col) => own.filter(col.includes).length)
      // 伏せた種類では、残りが 0 件だと、ほかの伏せた種類が 0 件だと分かる。0 件の内訳を 1 つ足して、残りが 5 件以上になるようにする
      const cells = nested ? suppressNested(base, counts) : suppressParts(base, hiddenTotal ? [...counts, 0] : counts).slice(0, counts.length)
      const goals = AREA_GOALS[subject]
      const issues = suppressOverlapping(base, goals.map((goal) => hits(goal).length), hiddenTotal)
      return [subject, {
        total: totals[i],
        cells,
        issues: goals.flatMap((goal, n) => { const count = issues[n]; return count === null ? [] : [{ goal, count }] }).sort((a, b) => b.count - a.count || a.goal - b.goal),
        hidden: issues.includes(null),
      }]
    })) as StatsReport['subjects'],
  }
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
// percent は画面の「割合」と同じ数(件数と割合のどちらを見ていても、同じ CSV で両方使える)
export type CsvRow = { column: string; subject: AreaSubject; goal: number; cases: SafeCount; percent: number | null; offered: SafeCount; resolved: SafeCount }

export function csvRows(cases: readonly StatsCase[], subjects: readonly AreaSubject[], columns: readonly StatsColumn[]): CsvRow[] {
  return subjects.flatMap((subject) => {
    const { own, hits } = bySubject(cases, subject)
    const rows = AREA_GOALS[subject].map((goal) => ({ goal, hit: hits(goal) }))
    return columns.flatMap((col) => {
      const total = own.filter(col.includes).length
      return rows.map(({ goal, hit }) => {
        const inside = hit.filter(col.includes)
        const { count, percent } = heatCell(inside.length, total)
        return {
          column: col.key, subject, goal,
          cases: count,
          percent,
          offered: safeCount(inside.filter((c) => c.hasOffer || c.status === 'MATCHED' || c.status === 'RESOLVED').length),
          resolved: safeCount(inside.filter((c) => c.status === 'RESOLVED').length),
        }
      })
    })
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
