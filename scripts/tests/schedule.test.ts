// 毎日の自動処理の締め切りと、支える側の札の「待っている時間」の見せ方。実行: npm run test:units
import assert from 'node:assert/strict'
import { autoCloseCutoffs, LONG_WAIT_HOURS, summaryRetryWindow, waitingLabel } from '../../src/lib/domain/schedule'

// 待っている時間: 24 時間までは時間、それより長いと日数。長く待っている印は 72 時間から(画面の見直し 所見 3)
assert.deepEqual(waitingLabel(5), { unit: 'hours', value: 5, long: false })
assert.deepEqual(waitingLabel(23.9), { unit: 'hours', value: 23, long: false })
assert.deepEqual(waitingLabel(24), { unit: 'days', value: 1, long: false })
assert.deepEqual(waitingLabel(LONG_WAIT_HOURS - 1), { unit: 'days', value: 2, long: false })
assert.deepEqual(waitingLabel(LONG_WAIT_HOURS), { unit: 'days', value: 3, long: true })
assert.deepEqual(waitingLabel(385), { unit: 'days', value: 16, long: true })
assert.deepEqual(waitingLabel(-3), { unit: 'hours', value: 0, long: false })

// 締め切り: 14 日・30 日・24 時間
const later = autoCloseCutoffs(new Date('2027-03-05T00:00:00Z'))
assert.equal(later.autoResolveBefore, '2027-02-19T00:00:00.000Z')
assert.equal(later.inactiveBefore, '2027-02-03T00:00:00.000Z')
assert.equal(later.escalateBefore, '2027-03-04T00:00:00.000Z')
// 14 日と 30 日は施行日(2027-01-04)から数える。公開の翌朝に、前のアプリの古い相談をまとめて終わらせない
const NEVER = '1970-01-01T00:00:00.000Z'
const nextMorning = autoCloseCutoffs(new Date('2027-01-05T02:00:00+09:00'))
assert.equal(nextMorning.autoResolveBefore, NEVER)
assert.equal(nextMorning.inactiveBefore, NEVER)
assert.equal(nextMorning.escalateBefore, '2027-01-03T17:00:00.000Z')
assert.equal(autoCloseCutoffs(new Date('2027-01-18T00:00:00+09:00')).autoResolveBefore, NEVER)
assert.equal(autoCloseCutoffs(new Date('2027-01-18T02:00:00+09:00')).autoResolveBefore, '2027-01-03T17:00:00.000Z')
assert.equal(autoCloseCutoffs(new Date('2027-02-03T00:00:00+09:00')).inactiveBefore, NEVER)
assert.equal(autoCloseCutoffs(new Date('2027-02-03T02:00:00+09:00')).inactiveBefore, '2027-01-03T17:00:00.000Z')
const now = new Date('2026-11-05T00:00:00Z')
// 解決の要約の作り直し(#229): 解決から 10 分〜30 日
assert.deepEqual(summaryRetryWindow(now), { after: '2026-10-06T00:00:00.000Z', before: '2026-11-04T23:50:00.000Z' })

console.log('schedule: ok')
