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

test('同意し直していない人を通す API は、同意する・退会する・記録の公開を止める・名前と顔写真を外す・自分の手伝いの応募とやりとりを見る、取り下げる・スマホへの通知を止めるものだけ', () => {
  const root = join(__dirname, '../../src/app/api')
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts') && readFileSync(join(root, f), 'utf8').includes('allowOutdatedConsent'))
  assert.deepEqual(files.map((f) => f.replaceAll('\\', '/')).sort(), ['me/consents/route.ts', 'me/line/complete/route.ts', 'me/line/reauth/route.ts', 'me/push/route.ts', 'me/record/publication/route.ts', 'me/record/route.ts', 'me/withdraw/route.ts', 'support/orgs/[id]/public-name/route.ts', 'support/profile/photo/route.ts'])
  // 手伝いの応募(#242)は、関門の requireApplicant を通るものだけ。どれも自分の応募の API
  const applicants = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts') && readFileSync(join(root, f), 'utf8').includes('requireApplicant('))
  assert.deepEqual(applicants.map((f) => f.replaceAll('\\', '/')).sort(), ['support/recruit-applications/[id]/route.ts', 'support/recruit-applications/route.ts', 'support/recruit-applications/talks/route.ts'])
  // やりとりの関門(requireTalk)は、読むときだけ通し、送るときは今の規約への同意を求める(動きは recruitmentApi.test.ts が見る)
  assert.match(readFileSync(join(root, 'support/recruit-applications/[id]/messages/route.ts'), 'utf8'), /requireTalk\(request, id, true\)/)
  // スマホへの通知の登録には、今の規約への同意が要る(webPush.test.ts が動きを見る)
  assert.match(readFileSync(join(root, 'me/push/route.ts'), 'utf8'), /function POST\(request: Request\) \{\n  const auth = await requireActiveAppUser\(request\)\n/)
  // 名前と顔写真の API で通すのは、外すときだけ
  for (const f of ['support/orgs/[id]/public-name/route.ts', 'support/profile/photo/route.ts']) {
    const src = readFileSync(join(root, f), 'utf8')
    assert.equal(src.split('allowOutdatedConsent').length, 2, f)
    assert.ok(src.indexOf('allowOutdatedConsent') > src.indexOf('export async function DELETE'), f)
  }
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

test('同意の画面は、規約とポリシーが「画面に示す」と約束したものを、閉じた先だけに入れない(前文・第5条3項・5項、ポリシー 第3条1項・第6条4項)', () => {
  const root = join(__dirname, '../..')
  const src = readFileSync(join(root, 'src/components/app/ConsentPanel.tsx'), 'utf8')
  // 開かなくても見える所(ConsentFields の、Disclosure の外)に、制度のページへのリンクと、2 つの同意の欄がある
  const fields = src.slice(src.indexOf('export function ConsentFields'), src.indexOf('export function ConsentPanel')).replace(/<Disclosure[^]*?<\/Disclosure>/g, '')
  for (const shown of ['FOREIGN_LAW_URL', "t('agree')", "t('translate.agree')", 'href="/terms"', 'href="/privacy"']) assert.ok(fields.includes(shown), shown)
  // 要点の 1 行(summary)を、どの行も出している
  const points = src.slice(src.indexOf('function ConsentPoints'), src.indexOf('function CompaniesAbroad'))
  for (const shown of ["title={t('abroad.title')} summary={t('abroad.summary')}", 'title={t(`points.${key}.title`)} summary={t(`points.${key}.summary`)}']) assert.ok(points.includes(shown), shown)
  // 会社・地域の相談は個人の支え手も読むこと、相談を AI の会社に送ること、自分の文も相手が押すと送られることは、開かなくても分かる
  const words = { ja: ['個人の支え手', 'AI', '自分か相手'], en: ['individual supporters', 'AI', 'I or the other person'], es: ['título individual', 'IA', 'yo o la otra persona'] }
  const city = { ja: '市区町村を登録すると', en: 'If you register your city or town', es: 'Si registras tu ciudad o municipio' }
  const countries = { ja: ['米国', 'シンガポール'], en: ['United States', 'Singapore'], es: ['Estados Unidos', 'Singapur'] }
  for (const [locale, names] of Object.entries(countries)) {
    const { consent } = JSON.parse(readFileSync(join(root, 'messages', locale, 'app.json'), 'utf8'))
    for (const name of names) assert.ok(consent.abroad.title.includes(name), `${locale}: 外国の会社の行の名前に ${name} がない`)
    const [who, ai, both] = words[locale as keyof typeof words]
    assert.ok(consent.points.whoSees.summary.includes(who) && consent.abroad.summary.includes(ai) && consent.translate.agree.includes(both), locale)
    // 読む人と、含まれうる情報は、要点の 1 行で見える
    for (const key of ['whoSees', 'sensitive', 'thread', 'records']) assert.ok(consent.points[key].summary && consent.points[key].body, `${locale}: ${key}`)
    // 市区町村が、契約した自治体などの担当者に分かることは、開いた先で読める(ポリシー 第4条。#269)
    assert.ok(consent.points.whoSees.body.includes(city[locale as keyof typeof city]), `${locale}: 市区町村の説明`)
  }
})

test('規約が名前を挙げている画面の言葉は、画面でも同じ(第3条の「あなたの相談に合いそうな支援団体」など)', () => {
  const root = join(__dirname, '../..')
  const terms = readFileSync(join(root, 'src/content/legal/terms.ts'), 'utf8')
  const { referrals, thread } = JSON.parse(readFileSync(join(root, 'messages/ja/consult.json'), 'utf8'))
  for (const text of [referrals.title, referrals.okToShare, thread.translate]) assert.ok(terms.includes(`「${text}」`), text)
  assert.ok(referrals.titleCount.startsWith(referrals.title))
})
