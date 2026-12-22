// コーディネーターの集計: 5 件に満たない数を伏せ、5 件以上はそのまま出す(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  blockColumns, blockPrefectures, columnTotals, csvField, csvRows, heatLevel, heatmap, JP_BLOCKS, municipalityColumns, periodStart, prefectureColumns, safeCount, statsState, summarize, toCsv,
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

console.log('ok coordinatorStats')
