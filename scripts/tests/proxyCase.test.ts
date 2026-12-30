// 代理の登録の入力(#229: 本人の地域と、書いている言語を受ける)。実行: npm run test:units
import assert from 'node:assert/strict'
import { supportStanding, type ContractPeriod } from '../../src/lib/domain/coordinator'
import { VETTING_STATUSES } from '../../src/lib/domain/orgVetting'
import { proxyCaseAccess, supporterCaseAccess, type SupporterFace } from '../../src/lib/domain/visibility'
import { proxyCaseSchema } from '../../src/lib/validation/proxy'

const base = { face: 'org:o-1', displayName: ' はな ', isMinor: false, country: 'JP', words: '家賃を払えない', locale: 'ja', consent: true }
const ok = (over: Record<string, unknown> = {}) => proxyCaseSchema.safeParse({ ...base, ...over }).success

const parsed = proxyCaseSchema.parse({ ...base, regionCode: 'JP-43', municipalityCode: '431010', locale: 'es' })
assert.equal(parsed.displayName, 'はな')
assert.deepEqual([parsed.country, parsed.regionCode, parsed.municipalityCode, parsed.locale], ['JP', 'JP-43', '431010', 'es'])

// 都道府県と市区町村は、本人に聞けないことがあるので任意。国は要る
assert.ok(ok())
assert.ok(ok({ regionCode: null, municipalityCode: null }))
assert.ok(!ok({ country: '' }))
assert.ok(!ok({ country: 'ZZ' }))
// 市区町村は団体コードだけ(番地まで書けないように。#173)
assert.ok(!ok({ regionCode: 'JP-43', municipalityCode: '熊本市中央区' }))
// 言語は画面に出している 3 つだけ。送られてこないときに日本語と決めつけない
assert.ok(ok({ locale: 'en' }))
for (const locale of ['zh', 'fr', '', undefined]) assert.ok(!ok({ locale }), String(locale))
assert.ok(!ok({ consent: false }))

// 登録した団体が、代理の相談を開けるか。団体の審査 × 契約 × 相談の状態 × 機微 × 2段階認証 × 同意 × 年齢 × 退会 の全部の組み合わせ。
// 期待する答えは、実装の式ではなく、規約の言葉の表で書く(支え手向け 第4条3・4項、第7条6項、約款の案 第13条1・4項)
const TODAY = '2027-06-01'
const c = (status: string, startsOn: string | null, endsOn: string | null, endReason: string | null = null, closedOn: string | null = null): ContractPeriod => ({ status, startsOn, endsOn, endReason, closedOn })
// 契約: いつ開けるか。USING = 使っている(どの相談も) / OVER = 満了か都合で終わった(終わっていない相談だけ) / NONE = 契約では開けない
const CONTRACTS: Record<string, { rows: ContractPeriod[]; gives: 'USING' | 'OVER' | 'NONE' }> = {
  契約なし: { rows: [], gives: 'NONE' },
  申し込みだけ: { rows: [c('REQUESTED', null, null)], gives: 'NONE' },
  始まる前: { rows: [c('ACTIVE', '2027-06-02', '2027-12-01')], gives: 'NONE' },
  使っている: { rows: [c('ACTIVE', '2027-01-01', '2027-06-01')], gives: 'USING' },
  期間が過ぎた: { rows: [c('ACTIVE', '2027-01-01', '2027-05-31')], gives: 'OVER' },
  前の版で終えた: { rows: [c('ENDED', '2027-01-01', '2027-03-01')], gives: 'OVER' },
  満了で終えた: { rows: [c('ENDED', '2027-01-01', '2027-03-01', 'EXPIRED')], gives: 'OVER' },
  都合で終えた: { rows: [c('ENDED', '2027-01-01', '2027-03-01', 'CONVENIENCE')], gives: 'OVER' },
  違反で解除した: { rows: [c('ENDED', '2027-01-01', '2027-03-01', 'VIOLATION')], gives: 'NONE' },
  お試しの満了のあと違反で解除した: { rows: [c('ACTIVE', '2026-01-01', '2026-06-30'), c('ENDED', '2026-07-01', '2027-03-01', 'VIOLATION')], gives: 'NONE' },
  始まる前に都合で終えた: { rows: [c('ENDED', '2027-05-01', '2027-05-01', 'CONVENIENCE', '2027-04-01')], gives: 'NONE' },
  違反のあと結び直して始まる前に終えた: { rows: [c('ENDED', '2027-01-01', '2027-03-01', 'VIOLATION', '2027-03-01'), c('ENDED', '2027-05-01', '2027-05-01', 'EXPIRED', '2027-04-01')], gives: 'NONE' },
  始まった日に都合で終えた: { rows: [c('ENDED', '2027-05-01', '2027-05-01', 'CONVENIENCE', '2027-05-01')], gives: 'OVER' },
  違反のあと結び直して満了した: { rows: [c('ENDED', '2026-01-01', '2026-03-01', 'VIOLATION'), c('ACTIVE', '2026-07-01', '2027-03-01')], gives: 'OVER' },
}
const both = [true, false]
let tried = 0
for (const vetting of VETTING_STATUSES) for (const [name, { rows, gives }] of Object.entries(CONTRACTS)) {
  const standing = supportStanding(vetting, rows, TODAY)
  for (const status of ['OPEN', 'MATCHED', 'RESOLVED', 'CLOSED', 'CANCELLED'] as const) for (const sensitive of both) for (const minor of both) for (const mfaVerified of both) for (const supporterConsent of both) for (const canSupportNow of both) for (const membershipActive of both) for (const withdrawn of both) {
    const face: SupporterFace & { kind: 'ORGANIZATION' } = { kind: 'ORGANIZATION', userId: 'staff', organizationId: 'o-1', organizationApproved: standing.canSupport, keepsOngoing: standing.keepsOngoing, membershipActive, mfaVerified }
    const theCase = { status, is_sensitive: sensitive, is_minor: minor, consultee_withdrawn_at: withdrawn ? '2027-05-01' : null }
    const running = status === 'OPEN' || status === 'MATCHED'
    const organizationOpens = vetting !== 'SUSPENDED' && (vetting === 'APPROVED' || gives === 'USING' || (gives === 'OVER' && running))
    const expected = withdrawn || !membershipActive || !canSupportNow || !organizationOpens ? 'NONE' : !supporterConsent ? 'CONSENT' : (sensitive || minor) && !mfaVerified ? 'LOCKED' : 'FULL'
    const label = `${vetting} ${name} ${JSON.stringify({ ...theCase, mfaVerified, supporterConsent, canSupportNow, membershipActive })}`
    assert.equal(proxyCaseAccess(theCase, face, { canSupportNow, supporterConsent, requireMfaForSensitive: true }), expected, label)
    // 支える側として見える範囲は広がっていない: 契約が終わった団体が開けるのは、選ばれて支援中の相談だけ
    if (!standing.canSupport) {
      const other = { ...theCase, visibility: 'LISTED', subject_type: 'PERSON' as const, subject_organization_id: null, owner_user_id: null, assignee_user_id: 'other' }
      assert.equal(supporterCaseAccess(other, face, { involved: false, requireMfaForSensitive: true }), 'NONE', label)
      if (status !== 'MATCHED') assert.equal(supporterCaseAccess(other, face, { involved: true, supporting: true, requireMfaForSensitive: true }), 'NONE', label)
    }
    tried += 1
  }
}
assert.equal(tried, VETTING_STATUSES.length * Object.keys(CONTRACTS).length * 5 * 2 ** 7)
console.log('proxyCase: ok')
