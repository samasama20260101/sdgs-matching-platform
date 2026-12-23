// 日本時間の日付(運営の画面)。実行: npm run test:units
import assert from 'node:assert/strict'
import { jstDay, jstTime } from '../../src/lib/domain/jstDate'
import { formatNewsDate } from '../../src/lib/news/format'

// UTC では前の日でも、日本時間の日付で書く
assert.equal(jstDay('2026-12-22T15:30:00Z'), '2026/12/23')
assert.equal(jstTime('2026-12-22T15:30:00Z'), '2026/12/23 00:30')
assert.equal(jstTime('2026-12-22T03:05:00Z'), '2026/12/22 12:05')
assert.equal(jstDay(null), '—')
assert.equal(jstDay('こわれた値'), '—')
assert.equal(formatNewsDate('2026-12-22T15:30:00Z', 'ja'), '2026年12月23日')
console.log('jstDate: ok')
