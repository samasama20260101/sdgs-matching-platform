// 規約への同意の判定(src/lib/domain/consents.ts)と、同意し直していない人を通す API が増えていないこと
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { consentStatus, isConsentOutdatedCode } from '../../src/lib/domain/consents'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION, hasSupporterConsent } from '../../src/lib/validation/person'

const TERMS = { document: 'TERMS', version: CURRENT_TERMS_VERSION }
const PRIVACY = { document: 'PRIVACY', version: CURRENT_PRIVACY_VERSION }
const SUPPORTER = { document: 'SUPPORTER_TERMS', version: CURRENT_SUPPORTER_TERMS_VERSION }

test('利用規約とプライバシーポリシーは、両方の今の版に同意していて初めて済みになる', () => {
  assert.equal(consentStatus([TERMS, PRIVACY]).terms, true)
  assert.equal(consentStatus([TERMS]).terms, false)
  assert.equal(consentStatus([PRIVACY]).terms, false)
  assert.equal(consentStatus([]).terms, false)
})

test('前の版への同意は数えない。前の版の行が残っていても、今の版の行があれば済み', () => {
  const old = [{ document: 'TERMS', version: 'old' }, { document: 'PRIVACY', version: 'old' }, { document: 'SUPPORTER_TERMS', version: 'old' }]
  assert.deepEqual(consentStatus(old), { terms: false, supporter: false })
  assert.deepEqual(consentStatus([...old, TERMS, PRIVACY, SUPPORTER]), { terms: true, supporter: true })
})

test('支え手向け利用規約は、ほかの 2 つと別に見る', () => {
  assert.deepEqual(consentStatus([TERMS, PRIVACY]), { terms: true, supporter: false })
  assert.deepEqual(consentStatus([SUPPORTER]), { terms: false, supporter: true })
})

test('支え手向けの同意は、成人の申告がそろわないと受け付けない', () => {
  assert.equal(hasSupporterConsent({ acceptSupporterTerms: true, declareAdult: true }), true)
  assert.equal(hasSupporterConsent({ acceptSupporterTerms: true }), false)
  assert.equal(hasSupporterConsent({ declareAdult: true }), false)
  assert.equal(hasSupporterConsent({ acceptSupporterTerms: true, declareAdult: false }), false)
})

test('画面が読み直すのは、同意し直しを求める印のときだけ', () => {
  assert.equal(isConsentOutdatedCode('TERMS_CONSENT_REQUIRED'), true)
  assert.equal(isConsentOutdatedCode('SUPPORTER_CONSENT_REQUIRED'), true)
  assert.equal(isConsentOutdatedCode('CONSENT_REQUIRED'), false)
  assert.equal(isConsentOutdatedCode(undefined), false)
})

test('同意し直していない人を通す API は、同意する・退会する・記録の公開を止めるものだけ', () => {
  const root = join(__dirname, '../../src/app/api')
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts') && readFileSync(join(root, f), 'utf8').includes('allowOutdatedConsent'))
  assert.deepEqual(files.map((f) => f.replaceAll('\\', '/')).sort(), ['me/consents/route.ts', 'me/line/complete/route.ts', 'me/line/reauth/route.ts', 'me/record/publication/route.ts', 'me/record/route.ts', 'me/withdraw/route.ts'])
})

test('相談を開く API は、同意や2段階認証がまだの人を caseBlockedResponse で止める(#229)', () => {
  const root = join(__dirname, '../../src/app/api')
  const users = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts')).map((f) => [f, readFileSync(join(root, f), 'utf8')] as const).filter(([, src]) => src.includes('await resolveCaseAccess('))
  assert.ok(users.length >= 7)
  for (const [f, src] of users) {
    assert.equal(src.split('return caseBlockedResponse(access)').length, src.split('await resolveCaseAccess(').length, f)
  }
})

test('支える側の読み取りの API は、支え手向け利用規約への同意を確かめる(#229)', () => {
  const root = join(__dirname, '../../src/app/api/support')
  assert.match(readFileSync(join(root, 'orgs/[id]/route.ts'), 'utf8'), /!auth\.consents\.supporter\) return supporterConsentResponse\(\)/)
  // 自分の記録は、立場がなくなった人には求めない(ownRecordBlocked。動きは contributionRecord.test.ts が見る)
  for (const f of ['contributions/route.ts', 'indicators/[code]/route.ts']) {
    assert.match(readFileSync(join(root, f), 'utf8'), /const blocked = await ownRecordBlocked\(auth\)\s+if \(blocked\) return blocked/, f)
  }
})
