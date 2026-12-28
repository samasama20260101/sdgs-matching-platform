import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { THANKS_WORDS, declinedOwnInvitation } from '../../src/lib/domain/offers'
import { countThanksWords } from '../../src/lib/domain/score'

const rows = [
  { kind: 'THANKS', case_id: 'case1', organization_id: 'org1' },
  { kind: 'THANKS', case_id: 'case2', organization_id: null },
]
const badges = [
  { case_id: 'case1', supporter_user_id: 'me', supporter_organization_id: 'org1', badge_key: 'very_satisfied' },
  { case_id: 'case1', supporter_user_id: 'other', supporter_organization_id: 'org2', badge_key: 'very_satisfied' },
  { case_id: 'case2', supporter_user_id: 'me', supporter_organization_id: null, badge_key: 'very_satisfied' },
  { case_id: 'case2', supporter_user_id: 'other', supporter_organization_id: null, badge_key: 'quick_response' },
  { case_id: 'case1', supporter_user_id: 'me', supporter_organization_id: 'org1', badge_key: 'old' },
]
assert.deepEqual(countThanksWords(rows, badges, 'me'), { very_satisfied: 2 })
assert.deepEqual(countThanksWords([], badges, 'me'), {})
assert.deepEqual(countThanksWords(rows, [], 'me'), {})
console.log('thanksWords: ok')

for (const locale of ['ja', 'en', 'es']) {
  const messages = JSON.parse(readFileSync(`messages/${locale}/sdgs.json`, 'utf8')) as { badge: Record<string, string> }
  for (const word of THANKS_WORDS) assert.ok(messages.badge[word], `${locale}: ${word}`)
}

// 招かれた団体が自分で断ったときだけ「招待を断りました」と出す。相談者の見送りと、断った人が分からないときは分けない
const members = new Set(['staff'])
const declined = { status: 'DECLINED', invited_by_offer_id: 'lead', declined_by_user_id: 'staff' }
assert.equal(declinedOwnInvitation(declined, members), true)
assert.equal(declinedOwnInvitation({ ...declined, declined_by_user_id: 'consultee' }, members), false)
assert.equal(declinedOwnInvitation({ ...declined, declined_by_user_id: null }, members), false)
assert.equal(declinedOwnInvitation({ ...declined, invited_by_offer_id: null }, members), false)
assert.equal(declinedOwnInvitation({ ...declined, status: 'PENDING' }, members), false)
