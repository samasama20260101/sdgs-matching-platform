// 団体の連絡先のメールへの知らせ(#229)。実行: npm run test:units
import assert from 'node:assert/strict'
import { consulteeOrganizationId, contactAddress } from '../../src/lib/domain/organizationContact'
import { buildNoticeEmail, buildNudgeEmail } from '../../src/lib/server/noticeEmail'

// 相談する側の団体: 会社・地域の相談と、本人が引き継ぐ前の代理の相談だけ
assert.equal(consulteeOrganizationId({ owner_user_id: 'u-1', subject_organization_id: 'o-1', proxy_organization_id: null }), 'o-1')
assert.equal(consulteeOrganizationId({ owner_user_id: null, subject_organization_id: null, proxy_organization_id: 'o-2' }), 'o-2')
assert.equal(consulteeOrganizationId({ owner_user_id: 'u-1', subject_organization_id: null, proxy_organization_id: 'o-2' }), null)
assert.equal(consulteeOrganizationId({ owner_user_id: 'u-1', subject_organization_id: null, proxy_organization_id: null }), null)

// 同じアドレスには 2 通送らない(大文字と小文字の違いは同じとみなす)
assert.equal(contactAddress('Office@example.org', ['staff@example.org']), 'Office@example.org')
assert.equal(contactAddress(' Office@example.org ', ['office@example.org']), null)
for (const empty of [null, '', '  ']) assert.equal(contactAddress(empty, []), null)

// 連絡先への文: 件名は同じ。止め方は団体のページで、「マイページ」の設定は案内しない
const ORIGIN = 'https://app.example'
const CONTACT = { id: 'o-9', name: 'テスト町 福祉課' }
const STOP = { ja: '「マイページ」', en: 'My page →', es: 'Mi página →' }
for (const locale of ['ja', 'en', 'es'] as const) {
  const prefix = locale === 'ja' ? '' : `/${locale}`
  const member = buildNoticeEmail(locale, 'CHOSEN', ORIGIN)
  const contact = buildNoticeEmail(locale, 'CHOSEN', ORIGIN, CONTACT)
  assert.equal(contact.subject, member.subject)
  assert.ok(member.text.includes(STOP[locale]))
  const nudge = { caseId: 'c-1', displayId: 'CASE-00012', coordinatorName: 'テスト支援センター', organizationId: 'o-9' }
  for (const mail of [contact, buildNudgeEmail(locale, nudge, ORIGIN, CONTACT)]) {
    assert.ok(!mail.text.includes(STOP[locale]), mail.text)
    assert.ok(mail.text.includes(`${ORIGIN}${prefix}/support/org/o-9`), mail.text)
    assert.ok(mail.text.includes(`${ORIGIN}${prefix}/contact`), mail.text)
    assert.ok(mail.text.includes(CONTACT.name), mail.text)
  }
  assert.ok(buildNudgeEmail(locale, nudge, ORIGIN).text.includes(STOP[locale]))
  assert.ok(contact.text.includes(`${ORIGIN}${prefix}/support\n`))
  // メンバーあての文には、団体の名前を入れない
  assert.ok(!member.text.includes(CONTACT.name))
}
// 手伝いの募集(#242)の知らせは、ほかの知らせと同じ件名と本文で、開く先だけが違う。参加が決まったときも見送られたときも同じ
for (const locale of ['ja', 'en', 'es']) {
  const base = buildNoticeEmail(locale, 'CHOSEN', ORIGIN)
  const page = '/support/org/1/recruitments/2'
  for (const [mail, to] of [[buildNoticeEmail(locale, 'RECRUIT_DECIDED', ORIGIN), '/support/applications'], [buildNoticeEmail(locale, 'RECRUIT_APPLIED', ORIGIN, undefined, page), page], [buildNoticeEmail(locale, 'RECRUIT_CANCELLED', ORIGIN, undefined, page), page], [buildNoticeEmail(locale, 'RECRUIT_MESSAGE', ORIGIN, undefined, page), page], [buildNoticeEmail(locale, 'RECRUIT_SETTLE', ORIGIN, undefined, page), page]] as const) {
    assert.equal(mail.subject, base.subject)
    assert.equal(mail.text.replace(`${ORIGIN}${locale === 'ja' ? '' : `/${locale}`}${to}\n`, `${ORIGIN}${locale === 'ja' ? '' : `/${locale}`}/support\n`), base.text)
    assert.ok(mail.text.includes(`${to}\n`), mail.text)
  }
}
console.log('organizationContact: ok')
