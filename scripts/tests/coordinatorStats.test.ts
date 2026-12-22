// コーディネーターの集計: 5 件未満を伏せ、5 件ごとに切り捨てて、引き算でも少ない数が分からないようにする(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  blockColumns, csvField, csvRows, heatLevel, heatmap, JP_BLOCKS, municipalityColumns, periodStart, prefectureColumns, safeCount, statsState, summarize, toCsv,
  type StatsCase,
} from '../../src/lib/domain/coordinatorStats'

assert.deepEqual([0, 1, 4, 5, 9, 10, 23].map(safeCount), [null, null, null, 5, 5, 10, 20])

// 引き算で少ない数が 1 つに決まらない。3 つの部分と合計を出したとき、伏せた部分に当てはまる数が、いつも 2 つ以上残る
const possible = new Map<string, Set<number>>()
for (let a = 0; a < 25; a++) for (let b = 0; b < 25; b++) for (let x = 0; x < 25; x++) {
  if (safeCount(a) !== null) continue
  const key = [safeCount(b), safeCount(x), safeCount(a + b + x)].join()
  possible.set(key, (possible.get(key) ?? new Set()).add(a))
}
assert.equal([...possible.values()].every((v) => v.size >= 2), true)
// 1 つの部分と合計(市 ⊂ 県、今月 ⊂ 3 か月)でも、差が 1 つに決まらない
const gaps = new Map<string, Set<number>>()
for (let inner = 0; inner < 25; inner++) for (let gap = 0; gap < 25; gap++) {
  const key = [safeCount(inner), safeCount(inner + gap)].join()
  gaps.set(key, (gaps.get(key) ?? new Set()).add(gap))
}
assert.equal([...gaps.values()].every((v) => v.size >= 2), true)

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
assert.deepEqual(s, { total: 45, waiting: 10, offered: 5, supporting: null, resolved: 20, closed: 5 })

const cell = (rows: ReturnType<typeof heatmap>, key: string, goal = 4) => rows.find((r) => r.goal === goal)!.cells[blockColumns().findIndex((x) => x.key === key)]
const blocks = heatmap([...many(23, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', indicatorCodes: ['1.1.1'] }), ...many(6, { regionCode: 'JP-27' }), ...many(3, { regionCode: 'JP-40' })], 'PERSON', blockColumns())
const edu = blocks.find((r) => r.goal === 4)!
assert.equal(edu.nation.count, 30)
// 割合は切り捨てた数どうし(20 / 35)で出す。23 / 35 で出すと、割合から元の数が分かる
assert.deepEqual(cell(blocks, 'kanto'), { count: 20, percent: 57 })
// 届いた相談が 20 件に満たない地域には、割合を出さない
assert.deepEqual(cell(blocks, 'kinki'), { count: 5, percent: null })
assert.deepEqual(cell(blocks, 'kyushu'), { count: null, percent: null })
// 指標のない社会課題の行も、0 でなく伏せて出す
assert.equal(blocks.find((r) => r.goal === 2)!.cells.every((x) => x.count === null), true)
// 相談者の種類が違う相談は混ざらない
assert.equal(heatmap(many(9, { subjectType: 'COMPANY' }), 'PERSON', blockColumns()).every((r) => r.nation.count === null), true)

const pref = heatmap([...many(9, { regionCode: 'JP-40' }), ...many(2, { regionCode: 'JP-13' })], 'PERSON', prefectureColumns(['JP-40'])).find((r) => r.goal === 4)!
assert.deepEqual([pref.nation.count, pref.cells[0].count], [10, 5])

// 市区町村の 3 列(市・県・全国)。政令市の区の相談も自分の市に入る
const own = { regionCode: 'JP-40', municipalityCode: '401307' }
const muni = (cases: StatsCase[]) => heatmap(cases, 'PERSON', municipalityColumns('401307', 'JP-40')).find((r) => r.goal === 4)!.cells.map((x) => x.count)
assert.deepEqual(muni([...many(6, own), ...many(5, { regionCode: 'JP-40' }), ...many(9, { regionCode: 'JP-13' })]), [5, 10, 20])
assert.deepEqual(muni([...many(3, own), ...many(5, { regionCode: 'JP-40' })]), [null, 5, 5])
assert.deepEqual(muni(many(6, { regionCode: 'JP-40', municipalityCode: '401315', municipalityParentCode: '401307' })), [5, 5, 5])

// CSV: 画面と同じ切り捨てと伏せ方
const rows = csvRows([...many(10, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', status: 'RESOLVED', hasOffer: true }), ...many(3, { regionCode: 'JP-01', status: 'RESOLVED', hasOffer: true })], ['PERSON'], blockColumns())
const row = (key: string) => rows.find((r) => r.column === key && r.goal === 4)!
assert.deepEqual(row('kanto'), { column: 'kanto', subject: 'PERSON', goal: 4, cases: 20, offered: 10, resolved: 10 })
assert.deepEqual(row('hokkaido'), { column: 'hokkaido', subject: 'PERSON', goal: 4, cases: null, offered: null, resolved: null })

// CSV の書き方: 式として動く文字で始まる値・カンマ・引用符
assert.equal(csvField('=1+1'), "'=1+1")
assert.equal(csvField('a,"b"'), '"a,""b"""')
assert.equal(csvField(12), '12')
assert.equal(toCsv(['a', 'b'], [[1, 'x']]), '﻿a,b\r\n1,x\r\n')

// ヒートマップの濃さ。伏せた数は色を付けない
const level = (count: number | null, percent: number | null, mode: 'count' | 'ratio') => heatLevel({ count, percent }, mode)
assert.deepEqual([null, 5, 9, 10, 19, 20, 29, 30].map((n) => level(n, null, 'count')), [0, 1, 1, 2, 2, 3, 3, 4])
assert.deepEqual([null, 0, 9, 10, 17, 18, 24, 25].map((n) => level(5, n, 'ratio')), [0, 1, 1, 2, 2, 3, 3, 4])

console.log('ok coordinatorStats')
