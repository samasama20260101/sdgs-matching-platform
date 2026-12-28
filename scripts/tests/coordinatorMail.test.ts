// コーディネーターの声かけと朝のメールの文面(#212)。実行: npm run test:units
import assert from 'node:assert/strict'
import { buildCoordinatorMorningEmail, buildNoticeEmail, buildNudgeEmail, type MorningSection } from '../../src/lib/server/noticeEmail'

const ORIGIN = 'https://app.example'
const nudge = { caseId: 'c-1', displayId: 'CASE-00012', coordinatorName: 'テスト支援センター', organizationId: 'o-9' }
const ja = buildNudgeEmail('ja', nudge, ORIGIN)
// 件名は、ほかの知らせと同じ 1 つだけ。どこからの何の知らせかは、本文の 1 行目で分かる
assert.equal(ja.subject, '明日もsamasama からのお知らせ')
for (const locale of ['ja', 'en', 'es']) {
  const mail = buildNudgeEmail(locale, nudge, ORIGIN)
  assert.equal(mail.subject, buildNoticeEmail(locale, 'CHOSEN', ORIGIN).subject, locale)
  const [first] = mail.text.split('\n')
  assert.ok(first.includes(nudge.coordinatorName) && first.includes(nudge.displayId), first)
}
assert.ok(ja.text.includes('テスト支援センターから、相談 CASE-00012 を見てほしい'))
assert.ok(ja.text.includes('https://app.example/support/cases/c-1?face=org:o-9'))
assert.ok(buildNudgeEmail('es', nudge, ORIGIN).text.includes('https://app.example/es/support/cases/c-1'))
assert.equal(buildNudgeEmail('xx', nudge, ORIGIN).subject, ja.subject)

// 朝のメール: 担当の種類が 2 つある中間支援団体だけ内訳を書く
const youth: MorningSection = { organizationId: 'o-1', label: '若者支援チーム', breakdown: true, fresh: { total: 3, region: 2, area: 2, both: 1 }, waiting: 5, locked: 0 }
const mail = buildCoordinatorMorningEmail('ja', [youth], ORIGIN)!
assert.equal(mail.subject, '【明日もsamasama】申し出がまだない相談が、新しく 3 件あります')
for (const line of ['若者支援チームの担当で、支え手からの申し出がまだない相談です。', '・担当の地域の相談 2 件', '・担当の社会課題の相談 2 件', '両方に当てはまる相談 1 件', '申し出を待っている相談は 5 件です。', 'https://app.example/support/coordinator?face=org:o-1']) assert.ok(mail.text.includes(line), line)
const city = buildCoordinatorMorningEmail('ja', [{ ...youth, label: 'テスト市', breakdown: false }], ORIGIN)!
assert.ok(!city.text.includes('・担当の地域'))
// 2段階認証がまだの人に伏せる相談は、全国の数だけを 1 回書く
assert.ok(!mail.text.includes('2段階認証'))
const withLocked = buildCoordinatorMorningEmail('ja', [{ ...youth, locked: 4 }, { ...youth, label: '就労支援チーム', locked: 4 }], ORIGIN)!
assert.equal(withLocked.text.split('2段階認証をすると見られる相談が、全国で 4 件あります').length, 2)
for (const locale of ['en', 'es']) assert.ok(buildCoordinatorMorningEmail(locale, [{ ...youth, locked: 4 }], ORIGIN)!.text.includes(': 4. '))
// 新しい相談のない担当は書かない。すべて 0 件なら送らない
const quiet = { ...youth, label: '就労支援チーム', fresh: { total: 0, region: 0, area: 0, both: 0 } }
assert.ok(!buildCoordinatorMorningEmail('ja', [youth, quiet], ORIGIN)!.text.includes('就労支援チーム'))
assert.equal(buildCoordinatorMorningEmail('ja', [quiet], ORIGIN), null)
assert.equal(buildCoordinatorMorningEmail('ja', [], ORIGIN), null)
console.log('ok coordinatorMail')
