// コーディネーターの集計: 5 件に満たない数を伏せ、5 件以上はそのまま出す(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  blockColumns, blockPrefectures, columnTotals, csvField, csvRows, heatLevel, heatmap, JP_BLOCKS, municipalityColumns, periodStart, prefectureColumns, reportData, safeCount, STATS_STATES, statsState, summarize, suppressNested, suppressOverlapping, suppressParts, toCsv,
  type StatsCase,
} from '../../src/lib/domain/coordinatorStats'

assert.deepEqual([0, 1, 4, 5, 9, 10, 23].map(safeCount), [null, null, null, 5, 9, 10, 23])

// 47 都道府県が、重ならず、漏れなく 8 つの地方に入る
assert.deepEqual(JP_BLOCKS.flatMap((b) => [...b.prefectures]).sort((a, b) => a - b), Array.from({ length: 47 }, (_, i) => i + 1))

// 期間: 日本時間の月の初めから。年をまたぐ
assert.deepEqual(periodStart('month', '2027-01-04'), { day: '2027-01-01', iso: '2026-12-31T15:00:00.000Z' })
assert.equal(periodStart('quarter', '2027-01-04').day, '2026-11-01')
assert.equal(periodStart('year', '2027-01-04').day, '2026-02-01')

const c = (o: Partial<StatsCase>): StatsCase => ({ subjectType: 'PERSON', indicatorCodes: ['4.1.1'], regionCode: 'JP-40', municipalityCode: null, municipalityParentCode: null, status: 'OPEN', hasOffer: false, ...o })
const many = (n: number, o: Partial<StatsCase>) => Array.from({ length: n }, () => c(o))

assert.equal(statsState({ status: 'OPEN', hasOffer: false }), 'waiting')
assert.equal(statsState({ status: 'OPEN', hasOffer: true }), 'offered')
assert.equal(statsState({ status: 'CANCELLED', hasOffer: false }), null)

// 件数: 取り消した相談は数えない
const s = summarize([...many(10, {}), ...many(6, { hasOffer: true }), ...many(2, { status: 'MATCHED' }), ...many(23, { status: 'RESOLVED' }), ...many(7, { status: 'CLOSED' }), ...many(9, { status: 'CANCELLED' })])
assert.deepEqual(s, { total: 48, waiting: 10, offered: 6, supporting: null, resolved: 23, closed: 7 })

const cell = (rows: ReturnType<typeof heatmap>, key: string, goal = 4) => rows.find((r) => r.goal === goal)!.cells[blockColumns().findIndex((x) => x.key === key)]
const blocks = heatmap([...many(23, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', indicatorCodes: ['1.1.1'] }), ...many(6, { regionCode: 'JP-27' }), ...many(3, { regionCode: 'JP-40' })], 'PERSON', blockColumns())
const edu = blocks.find((r) => r.goal === 4)!
assert.equal(edu.nation.count, 32)
// 割合は、その地域に届いた相談のうち(23 / 35)
assert.deepEqual(cell(blocks, 'kanto'), { count: 23, percent: 66 })
// 届いた相談が 20 件に満たない地域には、割合を出さない
assert.deepEqual(cell(blocks, 'kinki'), { count: 6, percent: null })
assert.deepEqual(cell(blocks, 'kyushu'), { count: null, percent: null })
// 割合の下限は、届いた相談 20 件ちょうど。20 件あっても、伏せた数の割合は出さない
const kanto = (hit: number, other: number) => cell(heatmap([...many(hit, { regionCode: 'JP-13' }), ...many(other, { regionCode: 'JP-13', indicatorCodes: ['1.1.1'] })], 'PERSON', blockColumns()), 'kanto')
assert.deepEqual([kanto(9, 10), kanto(9, 11), kanto(4, 30)], [{ count: 9, percent: null }, { count: 9, percent: 45 }, { count: null, percent: null }])
// 指標のない社会課題の行も、0 でなく伏せて出す
assert.equal(blocks.find((r) => r.goal === 2)!.cells.every((x) => x.count === null), true)
// 相談者の種類が違う相談は混ざらない
assert.equal(heatmap(many(9, { subjectType: 'COMPANY' }), 'PERSON', blockColumns()).every((r) => r.nation.count === null), true)

const pref = heatmap([...many(9, { regionCode: 'JP-40' }), ...many(2, { regionCode: 'JP-13' })], 'PERSON', prefectureColumns(['JP-40'])).find((r) => r.goal === 4)!
assert.deepEqual([pref.nation.count, pref.cells[0].count], [11, 9])

// 地方から都道府県へ: 九州・沖縄は 8 つ。1 つしかない北海道と、知らない名前は切り替えない
assert.deepEqual(blockPrefectures('kyushu'), ['JP-40', 'JP-41', 'JP-42', 'JP-43', 'JP-44', 'JP-45', 'JP-46', 'JP-47'])
assert.deepEqual([blockPrefectures('hokkaido'), blockPrefectures('x'), blockPrefectures(null)], [null, null, null])
// どの地方も、都道府県に分けた件数の合計が地方の件数と合う
const each = JP_BLOCKS.flatMap((b) => b.prefectures.map((n) => c({ regionCode: `JP-${String(n).padStart(2, '0')}` })))
for (const b of blockColumns()) {
  const list = blockPrefectures(b.key)
  if (list) assert.equal(prefectureColumns(list).reduce((sum, col) => sum + each.filter(col.includes).length, 0), each.filter(b.includes).length)
}
// 届いた相談の行: 社会課題の数によらず 1 件を 1 回だけ数え、5 件に満たない数は伏せる。取り消した相談と、種類の違う相談は数えない
assert.deepEqual(
  columnTotals([...many(6, { regionCode: 'JP-40', indicatorCodes: ['4.1.1', '1.1.1'] }), ...many(4, { regionCode: 'JP-43' }), ...many(9, { regionCode: 'JP-43', status: 'CANCELLED' }), ...many(9, { regionCode: 'JP-43', subjectType: 'COMPANY' })], 'PERSON', prefectureColumns(['JP-40', 'JP-43'])),
  { cells: [6, null], nation: 10 },
)

// 市区町村の 3 列(市・県・全国)。政令市の区の相談も自分の市に入る
const own = { regionCode: 'JP-40', municipalityCode: '401307' }
const muni = (cases: StatsCase[]) => heatmap(cases, 'PERSON', municipalityColumns('401307', 'JP-40')).find((r) => r.goal === 4)!.cells.map((x) => x.count)
assert.deepEqual(muni([...many(6, own), ...many(5, { regionCode: 'JP-40' }), ...many(9, { regionCode: 'JP-13' })]), [6, 11, 20])
assert.deepEqual(muni([...many(3, own), ...many(5, { regionCode: 'JP-40' })]), [null, 8, 8])
assert.deepEqual(muni(many(6, { regionCode: 'JP-40', municipalityCode: '401315', municipalityParentCode: '401307' })), [6, 6, 6])

// CSV: 画面と同じ伏せ方。割合も画面と同じ(22 / 33)
const rows = csvRows([...many(10, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', status: 'RESOLVED', hasOffer: true }), ...many(3, { regionCode: 'JP-01', status: 'RESOLVED', hasOffer: true }), ...many(11, { regionCode: 'JP-13', indicatorCodes: ['1.1.1'] })], ['PERSON'], blockColumns())
const row = (key: string) => rows.find((r) => r.column === key && r.goal === 4)!
assert.deepEqual(row('kanto'), { column: 'kanto', subject: 'PERSON', goal: 4, cases: 22, percent: 67, offered: 12, resolved: 12 })
assert.deepEqual(row('hokkaido'), { column: 'hokkaido', subject: 'PERSON', goal: 4, cases: null, percent: null, offered: null, resolved: null })

// CSV の書き方: 式として動く文字で始まる値・カンマ・引用符
assert.equal(csvField('=1+1'), "'=1+1")
assert.equal(csvField('a,"b"'), '"a,""b"""')
assert.equal(csvField(12), '12')
assert.equal(toCsv(['a', 'b'], [[1, 'x']]), '﻿a,b\r\n1,x\r\n')

// ヒートマップの濃さ。伏せた数は色を付けない
const level = (count: number | null, percent: number | null, mode: 'count' | 'ratio') => heatLevel({ count, percent }, mode)
assert.deepEqual([null, 5, 9, 10, 19, 20, 29, 30].map((n) => level(n, null, 'count')), [0, 1, 1, 2, 2, 3, 3, 4])
assert.deepEqual([null, 0, 9, 10, 17, 18, 24, 25].map((n) => level(5, n, 'ratio')), [0, 1, 1, 2, 2, 3, 3, 4])

// レポート: 5 件未満と、引き算で 5 件未満と分かる数を伏せる
assert.deepEqual(suppressParts(30, [10, 9, 6, 5, 0]), [10, 9, 6, null, null]) // 0 だけを伏せると 0 だと分かるので、次に小さい 5 も伏せる
assert.deepEqual(suppressParts(23, [10, 6, 7]), [10, 6, 7])
assert.deepEqual(suppressParts(25, [10, 6, 7]), [10, null, 7]) // 内訳に入らない 2 件(地域が分からない相談)も、引き算で分かる
assert.deepEqual(suppressParts(20, [12, 5, 3]), [12, null, null]) // 伏せた数が 1 つだけになる例
assert.deepEqual(suppressParts(9, [9, 0]), [null, null])
assert.deepEqual(suppressParts(4, [4]), [null])
assert.deepEqual(suppressParts(0, [0, 0]), [null, null])
assert.deepEqual(suppressNested(50, [12, 13]), [12, null])
assert.deepEqual(suppressNested(50, [12, 48]), [12, null])
assert.deepEqual(suppressNested(50, [3, 20]), [null, 20])
assert.deepEqual(suppressNested(12, [12, 12]), [null, null])
assert.deepEqual(suppressOverlapping(20, [18, 15, 6, 4]), [null, 15, 6, null])
assert.deepEqual(suppressOverlapping(20, [10, 8, 0]), [10, null, null])
assert.deepEqual(suppressOverlapping(20, [20, 10]), [20, 10])

// 個人の相談だけのとき: 会社・地域が 0 件だと分からないように個人の合計は伏せるが、内訳は載せられる分を載せる
const onlyPeople = reportData([...many(29, { regionCode: 'JP-40' }), ...many(23, { regionCode: 'JP-13', indicatorCodes: ['1.1.1'] })], prefectureColumns(['JP-40', 'JP-13']), false)
assert.deepEqual([onlyPeople.total, onlyPeople.subjects.PERSON], [52, { total: null, cells: [29, null], issues: [{ goal: 4, count: 29 }], hidden: true }])

// 乱数の相談で: 紙に載る数だけから、1〜4 件の数が引き算で出てこない。5 件未満の数は載らない。載せた数は本当の数
let seed = 20261229
const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n) }
const few = (n: number) => n >= 1 && n < 5
const [CITY, CITY_PREF] = municipalityColumns('401307', 'JP-40')
const LAYOUTS = [{ columns: blockColumns(), nested: false }, { columns: prefectureColumns(['JP-40', 'JP-13']), nested: false }, { columns: [CITY, CITY_PREF], nested: true }, { columns: [CITY], nested: false }]
const seen = { cells: 0, hidden: 0, issues: 0, under: 0 }
for (let n = 0; n < 1500; n += 1) {
  const cases = Array.from({ length: random(n % 3 === 0 ? 14 : 90) }, () => {
    const regionCode = [null, 'JP-40', 'JP-40', 'JP-13', 'JP-27', 'JP-01'][random(6)]
    return c({
      // 3 回に 1 回は、ほとんどが個人の相談(公開してすぐの形)
      subjectType: Math.floor(n / 4) % 3 === 0 && random(40) > 0 ? 'PERSON' : ['PERSON', 'PERSON', 'PERSON', 'COMPANY', 'COMMUNITY', 'NATION'][random(6)], regionCode, municipalityCode: regionCode === 'JP-40' && random(4) > 0 ? '401307' : null,
      status: ['OPEN', 'OPEN', 'MATCHED', 'RESOLVED', 'CLOSED', 'CANCELLED'][random(6)], hasOffer: random(2) === 0, indicatorCodes: ['4.1.1', '1.1.1', '3.1.1', '8.5.1'].filter(() => random(3) === 0),
    })
  })
  const { columns, nested } = LAYOUTS[n % LAYOUTS.length]
  const scope = n % LAYOUTS.length === 3 ? cases.filter(CITY.includes) : cases
  const report = reportData(scope, columns, nested)
  const counted = scope.filter((x) => statsState(x) !== null)
  const label = JSON.stringify(report)
  const partition = (total: number | null, parts: (number | null)[]) => {
    assert.ok(parts.every((x) => x === null || x >= 5), label)
    if (total === null) return assert.ok(parts.every((x) => x === null), label)
    const rest = total - parts.reduce<number>((a, b) => a + (b ?? 0), 0)
    assert.ok(rest >= 5 || (rest === 0 && !parts.includes(null)), label)
  }
  assert.equal(report.total, safeCount(counted.length))
  partition(report.total, Object.values(report.states))
  partition(report.total, Object.values(report.subjects).map((x) => x.total))
  // 件数を伏せた種類のうち、内訳が載るのは多くて 1 つ(2 つあると、合わせた引き算を考えないといけない)
  assert.ok(Object.values(report.subjects).filter((x) => x.total === null && (x.issues.length > 0 || x.cells.some((n) => n !== null))).length <= 1, label)
  for (const s of STATS_STATES) if (report.states[s] !== null) assert.equal(report.states[s], counted.filter((x) => statsState(x) === s).length)
  for (const [subject, r] of Object.entries(report.subjects)) {
    const own = counted.filter((x) => x.subjectType === subject)
    if (r.total !== null) assert.equal(r.total, own.length)
    r.cells.forEach((cell, i) => { if (cell !== null) assert.equal(cell, own.filter(columns[i].includes).length); seen[cell === null ? 'hidden' : 'cells'] += 1 })
    // 種類の件数を伏せたときに、紙から計算できる残り。残りから引いて 0 件になると、ほかの種類が 0 件だと分かるので、0 も許さない
    const base = r.total ?? (report.total ?? 0) - Object.values(report.subjects).reduce((a, b) => a + (b.total ?? 0), 0)
    const tells = (left: number) => (r.total === null ? left >= 0 && left < 5 : few(left))
    if (nested) {
      const shown = [...r.cells.filter((x) => x !== null), ...(r.cells.some((x) => x !== null) || r.total !== null ? [base] : [])]
      shown.forEach((x, i) => assert.ok(x >= 5 && (i === 0 || x - shown[i - 1] >= 5), label))
    } else if (r.total !== null) partition(r.total, r.cells)
    else if (r.cells.some((x) => x !== null)) assert.ok(r.cells.every((x) => x === null || x >= 5) && base - r.cells.reduce<number>((a, b) => a + (b ?? 0), 0) >= 5, label)
    seen.issues += r.issues.length
    if (r.total === null && r.cells.some((x) => x !== null)) seen.under += 1
    assert.ok(r.issues.every((x) => x.count >= 5 && x.count === own.filter((o) => o.indicatorCodes.some((code) => code.startsWith(`${x.goal}.`))).length && !tells(base - x.count)), label)
    if (r.issues.length > 0) assert.ok(!tells(base - r.issues.reduce((a, b) => a + b.count, 0)), label)
  }
}
assert.ok(seen.cells > 500 && seen.hidden > 1000 && seen.issues > 500 && seen.under > 50, JSON.stringify(seen))

console.log('ok coordinatorStats')
