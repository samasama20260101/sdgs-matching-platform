// コーディネーターの契約・担当・並び(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  feeWithTax,
  assignmentMatch, contractEndsOn, coordinatorKind, inScope, isAssigned, isContractActive, isContractOver, mailCounts, normalizeAssignment, rankAssigned, scopeCounts, supportStanding, upcomingStart,
  trialBlocker,
  type AssignableCase, type Assignment,
} from '../../src/lib/domain/coordinator'

// 申し込みの選択肢に中間支援団体がないので、NPO/NGO・公的機関・その他で登録した団体は中間支援団体として申し込める。会社・弁護士・相談する側の地域の団体は申し込めない
assert.equal(coordinatorKind('MUNICIPALITY'), 'MUNICIPALITY')
assert.deepEqual(['INTERMEDIARY', 'NPO', 'NGO', 'OTHER_PUBLIC', 'OTHER'].map(coordinatorKind), Array(5).fill('INTERMEDIARY'))
assert.deepEqual(['COMPANY', 'PRO_BONO_LAWYER', 'COMMUNITY', 'SCHOOL', null].map(coordinatorKind), Array(5).fill(null))

// 契約: 開始日と終了日の当日は使え、前の日と次の日は使えない
const active = { status: 'ACTIVE', startsOn: '2027-01-08', endsOn: '2027-07-07', endReason: null, closedOn: null }
assert.equal(isContractActive(active, '2027-01-07'), false)
assert.equal(isContractActive(active, '2027-01-08'), true)
assert.equal(isContractActive(active, '2027-07-07'), true)
assert.equal(isContractActive(active, '2027-07-08'), false)
for (const status of ['REQUESTED', 'ENDED', 'DECLINED']) assert.equal(isContractActive({ ...active, status }, '2027-02-01'), false)
assert.equal(isContractActive({ status: 'ACTIVE', startsOn: null, endsOn: null }, '2027-02-01'), false)
// 終わった契約: 期間が過ぎた・途中で終えた。始まる前・申し込みだけ・見送りは入らない
assert.equal(isContractOver(active, '2027-07-08'), true)
assert.equal(isContractOver(active, '2027-07-07'), false)
assert.equal(isContractOver({ ...active, status: 'ENDED' }, '2027-02-01'), true)
assert.equal(isContractOver({ ...active, status: 'ENDED' }, '2027-01-01'), false)
assert.equal(isContractOver({ ...active, status: 'DECLINED' }, '2027-08-01'), false)

// 使えるか: 審査で承認済み、または有効な契約がある。止めた団体は契約があっても使えない
assert.deepEqual(supportStanding('NOT_APPLIED', [active], '2027-02-01'), { canSupport: true, isCoordinator: true, keepsOngoing: false })
assert.deepEqual(supportStanding('NOT_APPLIED', [active], '2027-08-01'), { canSupport: false, isCoordinator: false, keepsOngoing: true })
assert.deepEqual(supportStanding('NOT_APPLIED', [{ ...active, status: 'REQUESTED' }], '2027-02-01'), { canSupport: false, isCoordinator: false, keepsOngoing: false })
assert.deepEqual(supportStanding('APPROVED', [], '2027-02-01'), { canSupport: true, isCoordinator: false, keepsOngoing: false })
assert.deepEqual(supportStanding('APPROVED', [active], '2027-08-01'), { canSupport: true, isCoordinator: false, keepsOngoing: true })
assert.deepEqual(supportStanding('SUSPENDED', [active], '2027-02-01'), { canSupport: false, isCoordinator: false, keepsOngoing: false })
// お試しのあとに本契約が続くときは、切れ目なく使える
const next = { status: 'ACTIVE', startsOn: '2027-07-08', endsOn: '2028-07-07', endReason: null, closedOn: null }
assert.equal(supportStanding('NOT_APPLIED', [active, next], '2027-07-08').isCoordinator, true)

// 終わった契約の続き: 満了・都合による終了は認め、違反による解除は認めない。いちばんあとに終わった契約で決める
const over = (startsOn: string, endsOn: string, endReason: string | null) => ({ status: 'ENDED', startsOn, endsOn, endReason, closedOn: endsOn })
const continues = (...contracts: Parameters<typeof supportStanding>[1]) => supportStanding('NOT_APPLIED', contracts, '2028-01-01').keepsOngoing
for (const reason of [null, 'EXPIRED', 'CONVENIENCE']) assert.equal(continues(over('2027-01-08', '2027-02-01', reason)), true, String(reason))
const violated = over('2027-01-08', '2027-02-01', 'VIOLATION')
assert.equal(continues(violated), false)
assert.equal(continues(active, over('2027-07-08', '2027-09-01', 'VIOLATION')), false)
// 違反と一緒に終えた、始まる前だった契約は、開始日も終了日もその日になる。同じ日に終わった契約が並んでいれば、違反のほうを見る
const beforeStart = over('2027-02-01', '2027-02-01', 'VIOLATION')
assert.equal(continues(violated, beforeStart), false)
assert.equal(continues(over('2027-01-08', '2027-02-01', null), beforeStart), false)
// そのあとに結び直した契約が満了したら、続けられる(始まるはずだった日を過ぎても、満了した契約より新しいとは数えない)
assert.equal(continues(violated, beforeStart, over('2027-03-01', '2027-12-01', null)), true)
// 違反のあとに結び直した契約が満了したときと、使っている契約があるとき
assert.equal(continues(violated, over('2027-07-08', '2027-09-01', 'CONVENIENCE')), true)
assert.deepEqual(supportStanding('NOT_APPLIED', [violated, next], '2028-01-01'), { canSupport: true, isCoordinator: true, keepsOngoing: false })
assert.deepEqual(supportStanding('APPROVED', [violated], '2028-01-01'), { canSupport: true, isCoordinator: false, keepsOngoing: false })

// お試しは 1 団体 1 回・6 か月まで。途中で終えたお試しも数え、見送った申し込みは数えない
const trial = (id: string, status: string, plan = 'TRIAL') => ({ id, plan, status })
const none6 = { startsOn: null, endsOn: null }
for (const status of ['REQUESTED', 'ACTIVE', 'ENDED']) assert.equal(trialBlocker([trial('a', status)], none6), 'USED', status)
assert.equal(trialBlocker([trial('a', 'DECLINED'), trial('b', 'ENDED', 'ANNUAL')], none6), null)
assert.equal(trialBlocker([trial('a', 'REQUESTED')], { ...none6, exceptId: 'a' }), null)
assert.equal(trialBlocker([trial('a', 'REQUESTED'), trial('b', 'ENDED')], { ...none6, exceptId: 'a' }), 'USED')
for (const [startsOn, last, tooLong] of [['2027-01-08', '2027-07-07', '2027-07-08'], ['2027-08-31', '2028-02-29', '2028-03-01'], ['2026-08-31', '2027-02-28', '2027-03-01']]) {
  assert.equal(trialBlocker([], { startsOn, endsOn: last }), null, last)
  assert.equal(trialBlocker([], { startsOn, endsOn: tooLong }), 'TOO_LONG', tooLong)
}

// 確認が済み、まだ始まっていない契約の開始日
assert.equal(upcomingStart([next, active], '2027-01-01'), '2027-01-08')
assert.equal(upcomingStart([active], '2027-01-08'), null)
assert.equal(upcomingStart([{ ...active, status: 'REQUESTED' }], '2027-01-01'), null)

// 終了日の初期値
assert.equal(contractEndsOn('2027-01-08', 6), '2027-07-07')
assert.equal(contractEndsOn('2027-04-01', 12), '2028-03-31')
assert.equal(contractEndsOn('2027-08-31', 6), '2028-02-29')
assert.equal(contractEndsOn('2026-08-31', 6), '2027-02-28')
assert.equal(contractEndsOn('2027-01-01', 12), '2027-12-31')

// 担当
const c = (o: Partial<AssignableCase>): AssignableCase => ({ subjectType: 'PERSON', indicatorCodes: [], regionCode: null, municipalityCode: null, municipalityParentCode: null, ...o })
const youth: Assignment = { nationwide: false, regionCodes: ['JP-40', 'JP-41'], municipalityCode: null, issueAreas: ['PERSON:4'] }
assert.deepEqual(assignmentMatch(c({ regionCode: 'JP-40', indicatorCodes: ['4.1.1'] }), youth), { area: true, region: true })
assert.deepEqual(assignmentMatch(c({ regionCode: 'JP-13', indicatorCodes: ['4.1.1'] }), youth), { area: true, region: false })
assert.deepEqual(assignmentMatch(c({ regionCode: 'JP-41', indicatorCodes: ['1.2.1'] }), youth), { area: false, region: true })
// 同じゴールでも、相談者の種類が違えば合わない
assert.deepEqual(assignmentMatch(c({ subjectType: 'COMPANY', regionCode: 'JP-13', indicatorCodes: ['4.1.1'] }), youth), { area: false, region: false })
// 市区町村: 同じ市だけ。政令市は区の相談も入る。同じ県の別の市・市区町村の分からない相談は入らない
const city: Assignment = { nationwide: false, regionCodes: [], municipalityCode: '401307', issueAreas: [] }
assert.equal(assignmentMatch(c({ regionCode: 'JP-40', municipalityCode: '401307' }), city).region, true)
assert.equal(assignmentMatch(c({ regionCode: 'JP-40', municipalityCode: '401315', municipalityParentCode: '401307' }), city).region, true)
assert.equal(assignmentMatch(c({ regionCode: 'JP-40', municipalityCode: '401005' }), city).region, false)
assert.equal(assignmentMatch(c({ regionCode: 'JP-40' }), city).region, false)
// 全国 + 社会課題は社会課題だけで決まり、全国だけならすべてが担当
const nation: Assignment = { nationwide: true, regionCodes: [], municipalityCode: null, issueAreas: ['PERSON:8'] }
assert.equal(isAssigned(assignmentMatch(c({ regionCode: 'JP-13', indicatorCodes: ['1.2.1'] }), nation), nation), false)
assert.equal(isAssigned(assignmentMatch(c({ regionCode: 'JP-13', indicatorCodes: ['8.5.1'] }), nation), nation), true)
const everything: Assignment = { ...nation, issueAreas: [] }
assert.equal(isAssigned(assignmentMatch(c({}), everything), everything), true)

// 表示の切り替えと件数: 担当 = 地域 + 社会課題 − 両方
const both = { area: true, region: true }, area = { area: true, region: false }, region = { area: false, region: true }, none = { area: false, region: false }
const matches = [both, both, area, area, region, none]
assert.deepEqual(scopeCounts(matches, youth), { mine: 5, region: 3, area: 4, all: 6 })
assert.equal(inScope(none, youth, 'mine'), false)
assert.equal(inScope(none, youth, 'all'), true)
assert.deepEqual(mailCounts(matches, youth), { total: 5, region: 3, area: 4, both: 2 })

// 並び: 両方 → 社会課題 → 地域。同じ段は届いた順
const r = (id: string, match: typeof both, createdAt: string) => ({ id, match, createdAt })
assert.deepEqual(rankAssigned([r('n', none, '2026-12-01'), r('r', region, '2026-12-02'), r('a2', area, '2026-12-05'), r('a1', area, '2026-12-03'), r('b', both, '2026-12-09')]).map((x) => x.id), ['b', 'a1', 'a2', 'r', 'n'])

// 担当の入力
const input = { nationwide: false, regionCodes: ['JP-40', 'JP-40'], municipalityCode: '401307', issueAreas: ['PERSON:4'] }
assert.deepEqual(normalizeAssignment('MUNICIPALITY', input), { ok: true, value: { nationwide: false, regionCodes: [], municipalityCode: '401307', issueAreas: [] } })
assert.deepEqual(normalizeAssignment('MUNICIPALITY', { ...input, municipalityCode: null }), { ok: false, reason: 'MUNICIPALITY_REQUIRED' })
assert.deepEqual(normalizeAssignment('INTERMEDIARY', input), { ok: true, value: { nationwide: false, regionCodes: ['JP-40'], municipalityCode: null, issueAreas: ['PERSON:4'] } })
assert.deepEqual(normalizeAssignment('INTERMEDIARY', { ...input, regionCodes: [], issueAreas: [] }), { ok: false, reason: 'EMPTY' })
assert.deepEqual(normalizeAssignment('INTERMEDIARY', { ...input, nationwide: true, issueAreas: [] }), { ok: true, value: { nationwide: true, regionCodes: [], municipalityCode: null, issueAreas: [] } })
// 契約の料金は税込で出す(1 円に満たない分は切り捨て)
assert.equal(feeWithTax(10000), 11000)
assert.equal(feeWithTax(1005), 1105)
console.log('ok coordinator')
