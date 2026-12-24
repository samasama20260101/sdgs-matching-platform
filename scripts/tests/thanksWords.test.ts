import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { THANKS_WORDS } from '../../src/lib/domain/offers'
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
