// コーディネーターの集計: 5 件未満を伏せ、引き算でも分からないようにする(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  blockColumns, csvField, csvRows, heatLevel, heatmap, JP_BLOCKS, municipalityColumns, periodStart, prefectureColumns, safeCount, safeParts, statsState, summarize, toCsv,
  type StatsCase,
} from '../../src/lib/domain/coordinatorStats'

assert.equal(safeCount(0), null)
assert.equal(safeCount(4), null)
assert.equal(safeCount(5), 5)
// 合計から引いて分かる「伏せた数の合計」が 5 件に満たないあいだは、残りの最も小さい数も伏せる
assert.deepEqual(safeParts([23, 31, 3, 8]), [23, 31, null, null])
assert.deepEqual(safeParts([23, 31, 3, 2]), [23, 31, null, null])
assert.deepEqual(safeParts([30, 1, 0, 0]), [null, null, null, null])
assert.deepEqual(safeParts([35, 0, 2, 161, 40]), [null, null, null, 161, 40])
assert.deepEqual(safeParts([0, 0]), [null, null])
assert.deepEqual(safeParts([23, 31, 9, 8]), [23, 31, 9, 8])
assert.deepEqual(safeParts([3]), [null])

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

// 件数: 取り消した相談は数えない。伏せた数は合計から分からない
const s = summarize([...many(10, {}), ...many(6, { hasOffer: true }), ...many(2, { status: 'MATCHED' }), ...many(20, { status: 'RESOLVED' }), ...many(7, { status: 'CLOSED' }), ...many(9, { status: 'CANCELLED' })])
assert.deepEqual(s, { total: 45, waiting: 10, offered: null, supporting: null, resolved: 20, closed: 7 })

// 地方: 5 件に満たない地方が九州の 3 件だけなら、全国の数から引いて分からないよう、次に少ない近畿も伏せる
const blocks = heatmap([...many(12, { regionCode: 'JP-13' }), ...many(6, { regionCode: 'JP-27' }), ...many(3, { regionCode: 'JP-40' })], 'PERSON', blockColumns())
const edu = blocks.find((r) => r.goal === 4)!
const col = (key: string) => blockColumns().columns.findIndex((x) => x.key === key)
assert.equal(edu.nation.count, 21)
assert.equal(edu.cells[col('kanto')].count, 12)
assert.equal(edu.cells[col('kanto')].percent, 100)
assert.equal(edu.cells[col('kinki')].count, null)
assert.equal(edu.cells[col('kyushu')].count, null)
assert.equal(edu.cells[col('kyushu')].percent, null)
// 指標のない社会課題の行も、0 でなく伏せて出す
assert.equal(blocks.find((r) => r.goal === 1)!.cells.every((x) => x.count === null), true)
// 相談者の種類が違う相談は混ざらない
assert.equal(heatmap(many(9, { subjectType: 'COMPANY' }), 'PERSON', blockColumns()).every((r) => r.nation.count === null), true)

// 都道府県: 担当の外の相談が 5 件未満なら、担当の県の数と全国の数の差で分かるので、担当の県も伏せる
const pref = heatmap([...many(9, { regionCode: 'JP-40' }), ...many(2, { regionCode: 'JP-13' })], 'PERSON', prefectureColumns(['JP-40'])).find((r) => r.goal === 4)!
assert.equal(pref.nation.count, 11)
assert.equal(pref.cells[0].count, null)
const pref2 = heatmap([...many(9, { regionCode: 'JP-40' }), ...many(8, { regionCode: 'JP-13' })], 'PERSON', prefectureColumns(['JP-40'])).find((r) => r.goal === 4)!
assert.equal(pref2.cells[0].count, 9)

// 市区町村の 3 列: 市と県の差が 5 件未満なら県を伏せ、次は市と全国の差で見る
const own = { regionCode: 'JP-40', municipalityCode: '401307' }
const muni = (cases: StatsCase[]) => heatmap(cases, 'PERSON', municipalityColumns('401307', 'JP-40')).find((r) => r.goal === 4)!.cells.map((x) => x.count)
assert.deepEqual(muni([...many(6, own), ...many(5, { regionCode: 'JP-40' }), ...many(9, { regionCode: 'JP-13' })]), [6, 11, 20])
assert.deepEqual(muni([...many(6, own), ...many(2, { regionCode: 'JP-40' }), ...many(9, { regionCode: 'JP-13' })]), [6, null, 17])
assert.deepEqual(muni([...many(3, own), ...many(5, { regionCode: 'JP-40' })]), [null, 8, 8])
// 政令市の区の相談も自分の市に入る
assert.deepEqual(muni(many(6, { regionCode: 'JP-40', municipalityCode: '401315', municipalityParentCode: '401307' })), [6, 6, 6])

// CSV: 相談が伏せられた行は、申し出・解決も伏せる。差が 5 件未満のときも伏せる
const rows = csvRows([...many(10, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', status: 'RESOLVED', hasOffer: true }), ...many(3, { regionCode: 'JP-01', status: 'RESOLVED', hasOffer: true }), ...many(8, { regionCode: 'JP-27' })], ['PERSON'], blockColumns())
const row = (key: string) => rows.find((r) => r.column === key && r.goal === 4)!
assert.deepEqual(row('kanto'), { column: 'kanto', subject: 'PERSON', goal: 4, cases: 22, offered: 12, resolved: 12 })
assert.deepEqual(row('hokkaido'), { column: 'hokkaido', subject: 'PERSON', goal: 4, cases: null, offered: null, resolved: null })
const near = csvRows([...many(2, { regionCode: 'JP-13' }), ...many(12, { regionCode: 'JP-13', status: 'RESOLVED', hasOffer: true }), ...many(6, { regionCode: 'JP-27' })], ['PERSON'], blockColumns()).find((r) => r.column === 'kanto' && r.goal === 4)!
assert.deepEqual([near.cases, near.offered, near.resolved], [14, null, null])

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
