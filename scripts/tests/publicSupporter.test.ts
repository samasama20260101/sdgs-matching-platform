// 公開の団体一覧で使う決まり。実行: npm run test:units
import assert from 'node:assert/strict'
import { isSupporterPurpose, publicSocialLinks, regionFirst, validateSocialLinks } from '../../src/lib/domain/publicSupporter'

// 相談のために登録した団体は、支え手として載せない
assert.equal(isSupporterPurpose({ purpose: 'CONSULT' }), false)
assert.equal(isSupporterPurpose({ purpose: 'SUPPORT' }), true)
assert.equal(isSupporterPurpose(null), true) // v1 から移った団体
assert.equal(isSupporterPurpose({}), true)

// SNS などのリンク: http(s) とアカウント名だけ。javascript: などは出さない
assert.deepEqual(publicSocialLinks({ website: 'https://npo.example/', twitter: '@npo_x', instagram: 'https://instagram.com/npo', facebook: 'javascript:alert(1)', line: '@npo-line' }), [
  { kind: 'website', href: 'https://npo.example/', label: '' },
  { kind: 'x', href: 'https://x.com/npo_x', label: '@npo_x' },
  { kind: 'instagram', href: 'https://instagram.com/npo', label: '' },
  { kind: 'line', href: null, label: '@npo-line' },
])
assert.deepEqual(publicSocialLinks({ website: 'javascript:alert(1)', twitter: 'javascript:alert(1)', instagram: 'a b' }), [])
assert.deepEqual(publicSocialLinks({ website: ' http://npo.example ' }), [{ kind: 'website', href: 'http://npo.example/', label: '' }])
assert.deepEqual(publicSocialLinks(null), [])
assert.deepEqual(publicSocialLinks({ line: 'x'.repeat(41) }), [])

// 見ている人の地域(全国を含む)を先に。それ以外の並びは変えない
const a = { id: 'a', nationwide: false, areas: [{ region_code: '13' }] }
const b = { id: 'b', nationwide: false, areas: [{ region_code: '43' }] }
const c = { id: 'c', nationwide: true, areas: [] }
const d = { id: 'd', nationwide: false, areas: [] }
const r = regionFirst([a, b, c, d], '43')
assert.deepEqual(r.items.map((s) => s.id), ['b', 'c', 'a', 'd'])
assert.equal(r.matched.size, 2)
assert.deepEqual(regionFirst([a, b], null).items.map((s) => s.id), ['a', 'b'])

// 団体が登録するウェブサイトと SNS。知られたサービスだけ名前で出し、似せたホスト名はそのまま出す。4 つ目は出さない
assert.deepEqual(publicSocialLinks({ website: 'example.org', line: 'https://lin.ee/test', others: ['youtube.com/@test', 'https://youtube.com.example.net/', 'https://note.com/test', 'https://tiktok.com/test'] }).map((l) => l.label), ['', '', 'YouTube', 'youtube.com.example.net', 'note'])
assert.deepEqual(validateSocialLinks({ website: 'example.org', others: [] }), { value: { website: 'https://example.org/', others: [] } })
assert.deepEqual(validateSocialLinks({ website: 'javascript:alert(1)' }), { code: 'SOCIAL_WEBSITE' })
assert.deepEqual(validateSocialLinks({ others: ['a.example', 'b.example', 'c.example', 'd.example'] }), { code: 'SOCIAL_OTHERS' })
assert.deepEqual(validateSocialLinks({ line: '@legacy' }), { code: 'SOCIAL_LINE' })
// サービスの欄は、そのサービスの URL だけを受ける
assert.deepEqual(validateSocialLinks({ facebook: 'https://facebook.com.example.net/a' }), { code: 'SOCIAL_FACEBOOK' })
assert.deepEqual(validateSocialLinks({ twitter: 'https://example.org/' }), { code: 'SOCIAL_TWITTER' })
assert.deepEqual(validateSocialLinks({ twitter: '@samasama', instagram: 'www.instagram.com/samasama', facebook: 'm.facebook.com/samasama', line: 'https://page.line.me/samasama', others: ['', 'https://www.threads.com/@a'] }), {
  value: { twitter: '@samasama', instagram: 'https://www.instagram.com/samasama', facebook: 'https://m.facebook.com/samasama', line: 'https://page.line.me/samasama', others: ['https://www.threads.com/@a'] },
})
assert.deepEqual(validateSocialLinks({ others: ['', 'javascript:alert(1)'] }), { code: 'SOCIAL_OTHERS_2' })

console.log('publicSupporter: ok')
