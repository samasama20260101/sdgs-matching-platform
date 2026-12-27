// 日本の営業日の数え方(#241)。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { businessDaysEnd, isBusinessDay, isJapaneseHoliday } from '../../src/lib/domain/businessDays'

// 内閣府「国民の祝日・休日」の一覧(syukujitsu.csv、2026-12-27 に写した)。次の年の分は毎年 2 月に出るので、出たら足す
const OFFICIAL: Record<number, string> = {
  2025: '1/1 1/13 2/11 2/23 2/24 3/20 4/29 5/3 5/4 5/5 5/6 7/21 8/11 9/15 9/23 10/13 11/3 11/23 11/24',
  2026: '1/1 1/12 2/11 2/23 3/20 4/29 5/3 5/4 5/5 5/6 7/20 8/11 9/21 9/22 9/23 10/12 11/3 11/23',
  2027: '1/1 1/11 2/11 2/23 3/21 3/22 4/29 5/3 5/4 5/5 7/19 8/11 9/20 9/23 10/11 11/3 11/23',
}

test('祝日は内閣府の一覧と 1 日も違わない', () => {
  for (const [year, list] of Object.entries(OFFICIAL)) {
    const found: string[] = []
    for (let at = Date.UTC(Number(year), 0, 1); at < Date.UTC(Number(year) + 1, 0, 1); at += 86_400_000) {
      const date = new Date(at)
      if (isJapaneseHoliday(date.toISOString().slice(0, 10))) found.push(`${date.getUTCMonth() + 1}/${date.getUTCDate()}`)
    }
    assert.equal(found.join(' '), list, year)
  }
})

test('土日・祝日・年末年始(12/29〜1/3)は営業日でない', () => {
  for (const day of ['2026-12-26', '2026-12-27', '2026-12-29', '2026-12-31', '2027-01-01', '2027-01-03', '2027-01-11', '2027-03-22']) assert.equal(isBusinessDay(day), false, day)
  for (const day of ['2026-12-25', '2026-12-28', '2027-01-04', '2027-01-12']) assert.equal(isBusinessDay(day), true, day)
})

test('3 営業日は、受けた日の次の営業日から数え、3 日目が終わるまで', () => {
  const jst = (s: string) => new Date(`${s}+09:00`)
  const cases: [from: string, end: string, why: string][] = [
    ['2026-12-14T10:00:00', '2026-12-18T00:00:00', '月曜 → 火水木'],
    ['2026-12-14T00:00:00', '2026-12-18T00:00:00', '日の始まり(UTC ではまだ前の日)'],
    ['2026-12-14T23:59:59', '2026-12-18T00:00:00', '日の終わり'],
    ['2026-12-18T16:20:00', '2026-12-24T00:00:00', '金曜 → 月火水(画面の案の例)'],
    ['2026-12-19T09:00:00', '2026-12-24T00:00:00', '土曜に届いた分は、金曜と同じ'],
    ['2026-12-25T09:00:00', '2027-01-06T00:00:00', '年末 → 12/28・1/4・1/5'],
    ['2026-12-30T09:00:00', '2027-01-07T00:00:00', '年末年始に届いた分 → 1/4・1/5・1/6'],
    ['2027-01-07T09:00:00', '2027-01-14T00:00:00', '連休(成人の日)をまたぐ → 1/8・1/12・1/13'],
    ['2026-09-18T09:00:00', '2026-09-29T00:00:00', '祝日にはさまれた日も休み → 9/24・25・28'],
  ]
  for (const [from, end, why] of cases) assert.equal(businessDaysEnd(jst(from), 3).toISOString(), jst(end).toISOString(), why)
})
