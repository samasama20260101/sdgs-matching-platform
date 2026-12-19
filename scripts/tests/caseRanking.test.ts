// 相談をさがす一覧の並べ方(#211)。実行: npm run test:units
import assert from 'node:assert/strict'
import { caseMatch, matchTier, rankCases, type RankCase, type RankFace } from '../../src/lib/domain/caseRanking'

const face: RankFace = { areas: ['PERSON:1', 'PERSON:4', 'COMMUNITY:4'], regionCodes: ['JP-43'], nationwide: false }
const c = (id: string, subjectType: string, indicatorCodes: string[], regionCode: string | null, createdAt: string): RankCase =>
  ({ id, subjectType, indicatorCodes, regionCode, createdAt })

// 社会課題: 相談者の種類 × ゴールで見る(同じゴール 4 でも、会社の相談は団体が COMPANY:4 を選んでいないので合わない)
assert.deepEqual(caseMatch(c('a', 'PERSON', ['4.1.1'], 'JP-13', '2026-12-01T00:00:00Z'), face), { area: true, region: false })
assert.deepEqual(caseMatch(c('a', 'COMPANY', ['4.1.1'], 'JP-43', '2026-12-01T00:00:00Z'), face), { area: false, region: true })
assert.deepEqual(caseMatch(c('a', 'COMMUNITY', ['4.7.1'], 'JP-43', '2026-12-01T00:00:00Z'), face), { area: true, region: true })
// 指標がない・地域がない相談は合わない
assert.deepEqual(caseMatch(c('a', 'PERSON', [], null, '2026-12-01T00:00:00Z'), face), { area: false, region: false })
// 全国の団体は地域がすべて合う(地域の分からない相談も)
assert.deepEqual(caseMatch(c('a', 'PERSON', [], null, '2026-12-01T00:00:00Z'), { ...face, nationwide: true }), { area: false, region: true })
// 種類の分からない相談は社会課題で合わせない
assert.equal(caseMatch(c('a', 'OTHER', ['4.1.1'], 'JP-43', '2026-12-01T00:00:00Z'), face).area, false)

assert.equal(matchTier({ area: true, region: true }), 0)
assert.equal(matchTier({ area: true, region: false }), 1)
assert.equal(matchTier({ area: false, region: true }), 2)
assert.equal(matchTier({ area: false, region: false }), 3)

// 段の順に並び、同じ段は届いた順(待っている時間が長い順)。同じ時刻は id の順
const cases = [
  c('none-old', 'PERSON', ['6.1.1'], 'JP-27', '2026-12-01T00:00:00Z'),
  c('region-old', 'PERSON', ['8.5.1'], 'JP-43', '2026-12-02T00:00:00Z'),
  c('area-new', 'PERSON', ['4.1.1'], 'JP-13', '2026-12-10T00:00:00Z'),
  c('both-new', 'PERSON', ['1.2.1', '4.1.1'], 'JP-43', '2026-12-12T00:00:00Z'),
  c('area-old', 'PERSON', ['1.2.1'], 'JP-01', '2026-12-03T00:00:00Z'),
  c('both-old-b', 'COMMUNITY', ['4.7.1'], 'JP-43', '2026-12-05T00:00:00Z'),
  c('both-old-a', 'PERSON', ['4.1.1'], 'JP-43', '2026-12-05T00:00:00Z'),
]
assert.deepEqual(rankCases(cases, face).map((x) => x.id), ['both-old-a', 'both-old-b', 'both-new', 'area-old', 'area-new', 'region-old', 'none-old'])
// 元の配列は変えない
assert.equal(cases[0].id, 'none-old')
// 社会課題を選んでいない支え手は、地域が合う相談が上、あとは届いた順(今までの並びと同じ)
assert.deepEqual(rankCases(cases, { areas: [], regionCodes: ['JP-43'], nationwide: false }).map((x) => x.id), ['region-old', 'both-old-a', 'both-old-b', 'both-new', 'none-old', 'area-old', 'area-new'])

console.log('caseRanking: ok')
