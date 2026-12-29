// v2.0 の決まりの芯(年齢・スコア・機微・見える範囲・引き継ぎコード)。実行: npm run test:units
import assert from 'node:assert/strict'
import { canSupportAtAge, currentAge, fullYearsBetween, isMinorAge, needsGuardianConsent, parseAgeInput, todayInTokyo } from '../../src/lib/domain/age'
import { growthSince, summarizeContributions, resolvedForIndicator } from '../../src/lib/domain/score'
import { deriveSensitivity, isSensitiveByReasons, normalizeReasons, raiseSensitivityWithAi, markSensitiveByAdmin } from '../../src/lib/domain/sensitivity'
import { canOffer, offerBlock, offererMayOpen, proxyCaseAccess, supporterCaseAccess, type CaseForVisibility, type SupporterFace } from '../../src/lib/domain/visibility'
import { formatHandoverCode, HANDOVER_ALPHABET, normalizeHandoverInput } from '../../src/lib/domain/handover'

// ---- 年齢: 登録日の年齢を基準日から1年ごとに進める
assert.equal(fullYearsBetween('2026-11-05', '2026-11-05'), 0)
assert.equal(fullYearsBetween('2026-11-05', '2027-11-04'), 0)
assert.equal(fullYearsBetween('2026-11-05', '2027-11-05'), 1)
assert.equal(fullYearsBetween('2026-11-05', '2031-01-01'), 4)
assert.equal(fullYearsBetween('2028-02-29', '2029-02-28'), 0) // うるう日の基準は平年では 3/1 に進む
assert.equal(fullYearsBetween('2028-02-29', '2029-03-01'), 1)
assert.equal(fullYearsBetween('2027-01-01', '2026-01-01'), 0) // 基準日より前は進めない
assert.equal(currentAge(17, '2026-11-05', '2027-11-04'), 17)
assert.equal(currentAge(17, '2026-11-05', '2027-11-05'), 18)
assert.equal(currentAge(null, null, '2027-01-01'), null)
assert.equal(currentAge(129, '2026-01-01', '2030-01-01'), 130) // 上限で止める
assert.equal(isMinorAge(17), true)
assert.equal(isMinorAge(18), false)
assert.equal(isMinorAge(null), false)
assert.equal(needsGuardianConsent(15), true)
assert.equal(needsGuardianConsent(16), false)
assert.equal(needsGuardianConsent(0), true)
assert.equal(needsGuardianConsent(null), false)
// 支える側は18歳以上(どの国でも同じ)。年齢が分からない人(v1 から来た人)は止めない
assert.equal(canSupportAtAge(17), false)
assert.equal(canSupportAtAge(18), true)
assert.equal(canSupportAtAge(0), false)
assert.equal(canSupportAtAge(null), true)
assert.equal(parseAgeInput('16'), 16)
assert.equal(parseAgeInput(' 40 '), 40)
assert.equal(parseAgeInput('16.5'), null)
assert.equal(parseAgeInput('-1'), null)
assert.equal(parseAgeInput('131'), null)
assert.equal(parseAgeInput(''), null)
assert.equal(todayInTokyo(new Date('2026-11-05T15:30:00Z')), '2026-11-06') // UTC 15:30 は JST の翌日
assert.equal(todayInTokyo(new Date('2026-11-05T14:59:00Z')), '2026-11-05')

// ---- 社会貢献の記録(11/12): 解決した相談の数で数える。人口は掛けない。ありがとうは別に数える
const now = new Date('2026-11-12T00:00:00Z')
// 新しい順に渡す。c1 は解決のときに指標 2 つ、あとで運営が 1 つ外した(最新の指標は 1.3.1 だけ)
const summary = summarizeContributions([
  { kind: 'CORRECTION', indicator_codes: ['1.3.1'], case_id: 'c1', created_at: '2026-11-10T00:00:00Z' },
  { kind: 'THANKS', indicator_codes: [], case_id: 'c2', created_at: '2026-11-09T00:00:00Z' },
  { kind: 'THANKS', indicator_codes: [], case_id: 'c1', created_at: '2026-11-08T00:00:00Z' },
  { kind: 'RESOLVED', indicator_codes: ['1.3.1'], case_id: 'c2', created_at: '2026-11-01T00:00:00Z' },
  { kind: 'RESOLVED', indicator_codes: ['1.3.1', '4.4.1'], case_id: 'c1', created_at: '2026-03-01T00:00:00Z' },
], now)
assert.equal(summary.resolvedCases, 2)
assert.equal(summary.thanks, 2)
assert.deepEqual(summary.byIndicator, { '1.3.1': 2 })
assert.deepEqual(summary.growth, { month: 1, year: 2 }) // c2 はこの30日、c1 は8か月前
// 解決のときは指標が未確定で、あとで確定・入れ替えた(点は同じでも、最新の訂正の指標で数える)
const later = summarizeContributions([
  { kind: 'CORRECTION', indicator_codes: ['1.3.1', '11.1.1'], case_id: 'c3', created_at: '2026-11-11T00:00:00Z' },
  { kind: 'CORRECTION', indicator_codes: ['1.3.1'], case_id: 'c3', created_at: '2026-11-10T00:00:00Z' },
  { kind: 'RESOLVED', indicator_codes: [], case_id: 'c3', created_at: '2025-01-01T00:00:00Z' },
], now)
assert.deepEqual(later.byIndicator, { '1.3.1': 1, '11.1.1': 1 })
assert.deepEqual(later.growth, { month: 0, year: 0 })
// 訂正だけで解決の行がない相談は数えない
assert.equal(summarizeContributions([{ kind: 'CORRECTION', indicator_codes: ['1.3.1'], case_id: 'c9', created_at: '2026-11-10T00:00:00Z' }], now).resolvedCases, 0)
// 明日もsamasama 全体の数: 同じ相談は1回だけ(複数の団体で解決しても)。解決の時刻がないものは数に入れ、増えた数には入れない
assert.deepEqual(resolvedForIndicator([
  { case_id: 'a', resolved_at: '2026-11-01T00:00:00Z' },
  { case_id: 'a', resolved_at: '2026-11-01T00:00:00Z' },
  { case_id: 'b', resolved_at: '2025-12-01T00:00:00Z' },
  { case_id: 'c', resolved_at: null },
], now), { count: 3, growth: { month: 1, year: 2 } })
assert.deepEqual(growthSince([Date.parse('2026-12-01T00:00:00Z')], now), { month: 0, year: 0 }) // 未来の時刻は数えない

// ---- 機微(#133): 書いた言葉と18歳未満が下限・AI は上げるだけ・AI が使えなければ機微・運営はどちらにも直せる
const urgent = new Set(['3.4.2', '16.1.1'])
const aiPlain = { ok: true as const, indicatorCodes: ['1.1.1'], sensitive: false }
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: false, urgentCodes: urgent, ai: aiPlain }), { isSensitive: false, reasons: [] })
// 下限: 書いた言葉・18歳未満は、AI が「機微でない」と言っても機微
assert.deepEqual(deriveSensitivity({ urgentWords: true, isMinor: false, urgentCodes: urgent, ai: aiPlain }), { isSensitive: true, reasons: ['WORDS'] })
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: true, urgentCodes: urgent, ai: aiPlain }), { isSensitive: true, reasons: ['MINOR'] })
// AI は上げる方向: 機微の印のある指標(緊急の印・追加の印)と、AI の判定
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: false, urgentCodes: urgent, ai: { ok: true, indicatorCodes: ['3.4.2'], sensitive: false } }).reasons, ['INDICATOR'])
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: false, urgentCodes: urgent, ai: { ok: true, indicatorCodes: ['3.5.1'], sensitive: false } }).reasons, ['INDICATOR'])
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: false, urgentCodes: urgent, ai: { ok: true, indicatorCodes: [], sensitive: true } }).reasons, ['AI'])
// AI が使えない・時間切れ・壊れた応答のときは機微(理由で分かるように)
assert.deepEqual(deriveSensitivity({ urgentWords: false, isMinor: false, urgentCodes: urgent, ai: { ok: false } }), { isSensitive: true, reasons: ['AI_UNAVAILABLE'] })
assert.deepEqual(deriveSensitivity({ urgentWords: true, isMinor: true, urgentCodes: urgent, ai: { ok: false } }).reasons, ['WORDS', 'MINOR', 'AI_UNAVAILABLE'])
// あとから AI を重ねる: 上げるだけで、今ある理由(AI が使えなかった印も)は消さない
assert.deepEqual(raiseSensitivityWithAi(['AI_UNAVAILABLE'], { indicatorCodes: ['1.1.1'], sensitive: false }, urgent), { isSensitive: true, reasons: ['AI_UNAVAILABLE'] })
assert.deepEqual(raiseSensitivityWithAi([], { indicatorCodes: ['16.1.1'], sensitive: true }, urgent), { isSensitive: true, reasons: ['INDICATOR', 'AI'] })
assert.deepEqual(raiseSensitivityWithAi([], { indicatorCodes: [], sensitive: false }, urgent), { isSensitive: false, reasons: [] })
// 運営が外した相談は、AI だけでは戻さない(理由は記録として足す)
assert.deepEqual(raiseSensitivityWithAi(['AI_UNAVAILABLE', 'ADMIN_CLEARED'], { indicatorCodes: [], sensitive: true }, urgent), { isSensitive: false, reasons: ['AI', 'AI_UNAVAILABLE', 'ADMIN_CLEARED'] })
// 運営は機微にできる。自動の理由は残し、過去の解除を上書きする
assert.deepEqual(markSensitiveByAdmin(['AI_UNAVAILABLE', 'ADMIN_CLEARED']), { isSensitive: true, reasons: ['AI_UNAVAILABLE', 'ADMIN'] })
assert.deepEqual(markSensitiveByAdmin([]), { isSensitive: true, reasons: ['ADMIN'] })
assert.deepEqual(markSensitiveByAdmin(['WORDS', 'ADMIN']), { isSensitive: true, reasons: ['WORDS', 'ADMIN'] })
assert.equal(isSensitiveByReasons(['MINOR', 'ADMIN_CLEARED']), false) // 18歳未満の見える範囲は is_minor が別に守る(visibility.ts)
assert.equal(isSensitiveByReasons([]), false)
// DB から読んだ理由は、知っている名前だけに絞る
assert.deepEqual(normalizeReasons(['MINOR', 'x', 'MINOR', 'WORDS']), ['WORDS', 'MINOR'])
assert.deepEqual(normalizeReasons(null), [])

// ---- 見える範囲
const base: CaseForVisibility = {
  status: 'OPEN', visibility: 'LISTED', subject_type: 'PERSON', subject_organization_id: null,
  owner_user_id: 'owner', assignee_user_id: 'owner', is_sensitive: false, is_minor: false, consultee_withdrawn_at: null,
}
const org: SupporterFace = { kind: 'ORGANIZATION', userId: 'staff', organizationId: 'npo', organizationApproved: true, membershipActive: true, mfaVerified: false }
const person: SupporterFace = { kind: 'INDIVIDUAL', userId: 'helper', profileActive: true }
const opts = { involved: false, requireMfaForSensitive: true }
// 個人の相談は団体だけ
// 待っている申し出の支え手が、いまもその相談を開けるか
const offerOf = (kind: string, userId: string, organizationId: string | null) => ({ supporter_kind: kind, supporter_user_id: userId, supporter_organization_id: organizationId })
const byPerson = offerOf('INDIVIDUAL', 'helper', null), byOrg = offerOf('ORGANIZATION', 'helper', 'supporting-org')
const companyCase: CaseForVisibility = { ...base, subject_type: 'COMPANY', subject_organization_id: 'asking-org', owner_user_id: 'asker', assignee_user_id: 'asker' }
for (const [c, person, organization] of [
  [companyCase, true, true], [{ ...companyCase, is_sensitive: true }, false, true], [{ ...companyCase, is_minor: true }, false, true],
  // 個人の相談は、個人の支え手には開けない / 申し出たあとに、その人が相談の担当になった / 公開をやめた・支援中になった相談は、申し出た人には見える
  [{ ...companyCase, subject_type: 'PERSON' }, false, true], [{ ...companyCase, assignee_user_id: 'helper' }, false, true], [{ ...companyCase, subject_organization_id: 'supporting-org' }, true, false],
  [{ ...companyCase, visibility: 'UNLISTED', status: 'MATCHED' }, true, true],
] as [CaseForVisibility, boolean, boolean][]) assert.deepEqual([offererMayOpen(c, byPerson), offererMayOpen(c, byOrg)], [person, organization])

assert.equal(supporterCaseAccess(base, org, opts), 'FULL')
assert.equal(supporterCaseAccess(base, person, opts), 'NONE')
// 会社・地域の相談は個人の支え手にも。機微・18歳未満は出さない
const company = { ...base, subject_type: 'COMPANY' as const, subject_organization_id: 'corp' }
assert.equal(supporterCaseAccess(company, person, opts), 'FULL')
assert.equal(supporterCaseAccess({ ...company, is_sensitive: true }, person, opts), 'NONE')
assert.equal(supporterCaseAccess({ ...company, is_minor: true }, person, opts), 'NONE')
// 機微な相談は団体でも2段階認証がまだなら中身を見せない
assert.equal(supporterCaseAccess({ ...base, is_sensitive: true }, org, opts), 'LOCKED')
assert.equal(supporterCaseAccess({ ...base, is_sensitive: true }, { ...org, mfaVerified: true }, opts), 'FULL')
assert.equal(supporterCaseAccess({ ...base, is_minor: true }, org, { ...opts, requireMfaForSensitive: false }), 'FULL')
// 承認前の団体・所属が外れた人には何も見えない
assert.equal(supporterCaseAccess(base, { ...org, organizationApproved: false }, opts), 'NONE')
assert.equal(supporterCaseAccess(base, { ...org, membershipActive: false }, opts), 'NONE')
// コーディネーターの契約が終わった団体(#212): 支援中の相談だけを最後まで開ける。新しい相談・申し出中の相談は見えない
const over: SupporterFace = { ...org, organizationApproved: false, keepsOngoing: true }
assert.equal(supporterCaseAccess(base, over, opts), 'NONE')
assert.equal(supporterCaseAccess(base, over, { ...opts, involved: true }), 'NONE')
const chosen = { ...opts, involved: true, supporting: true }
assert.equal(supporterCaseAccess({ ...base, status: 'MATCHED' }, over, chosen), 'FULL')
// 終わった相談は、支えていた団体でも開けない(契約のない団体が、相談の中身を期限なく読めてしまうため)
for (const status of ['OPEN', 'RESOLVED', 'CLOSED', 'CANCELLED'] as const) assert.equal(supporterCaseAccess({ ...base, status }, over, chosen), 'NONE')
assert.equal(supporterCaseAccess({ ...base, status: 'MATCHED', is_sensitive: true }, over, { ...opts, involved: true, supporting: true }), 'LOCKED')
assert.equal(supporterCaseAccess({ ...base, status: 'MATCHED' }, { ...over, membershipActive: false }, { ...opts, involved: true, supporting: true }), 'NONE')
assert.equal(supporterCaseAccess({ ...base, status: 'MATCHED' }, { ...org, organizationApproved: false }, { ...opts, involved: true, supporting: true }), 'NONE')
// 代理登録の相談(#229): 登録した団体のメンバーも、支える側と同じ関門を通る
const proxy = { status: 'OPEN' as const, is_sensitive: false, is_minor: false, consultee_withdrawn_at: null }
const ready = { canSupportNow: true, supporterConsent: true, requireMfaForSensitive: true }
assert.equal(proxyCaseAccess(proxy, org, ready), 'FULL')
// 終わった相談も、団体が使える状態なら開ける(相談する側なので)
for (const status of ['MATCHED', 'RESOLVED', 'CLOSED', 'CANCELLED'] as const) assert.equal(proxyCaseAccess({ ...proxy, status }, org, ready), 'FULL')
// 抜けた人・承認前や止めた団体・18歳未満の人は開けない。同意や2段階認証の案内も出さない
assert.equal(proxyCaseAccess(proxy, null, ready), 'NONE')
assert.equal(proxyCaseAccess(proxy, { ...org, membershipActive: false }, ready), 'NONE')
assert.equal(proxyCaseAccess({ ...proxy, is_sensitive: true }, { ...org, organizationApproved: false }, { ...ready, supporterConsent: false }), 'NONE')
assert.equal(proxyCaseAccess(proxy, org, { ...ready, canSupportNow: false }), 'NONE')
// 契約が終わった団体は、終わっていない相談だけ(全部の組み合わせは proxyCase.test.ts)
for (const status of ['OPEN', 'MATCHED'] as const) assert.equal(proxyCaseAccess({ ...proxy, status }, over, ready), 'FULL')
for (const status of ['RESOLVED', 'CLOSED', 'CANCELLED'] as const) assert.equal(proxyCaseAccess({ ...proxy, status }, over, ready), 'NONE')
// 同意 → 2段階認証の順に案内する(支える側の画面と同じ)
assert.equal(proxyCaseAccess(proxy, org, { ...ready, supporterConsent: false }), 'CONSENT')
assert.equal(proxyCaseAccess({ ...proxy, is_sensitive: true }, org, { ...ready, supporterConsent: false }), 'CONSENT')
assert.equal(proxyCaseAccess({ ...proxy, is_sensitive: true }, org, ready), 'LOCKED')
assert.equal(proxyCaseAccess({ ...proxy, is_minor: true }, org, ready), 'LOCKED')
assert.equal(proxyCaseAccess({ ...proxy, is_sensitive: true }, { ...org, mfaVerified: true }, ready), 'FULL')
assert.equal(proxyCaseAccess({ ...proxy, is_sensitive: true }, org, { ...ready, requireMfaForSensitive: false }), 'FULL')
// 自分の相談・自分の団体の相談は支える側に出さない
assert.equal(supporterCaseAccess({ ...base, owner_user_id: 'staff' }, org, opts), 'NONE')
assert.equal(supporterCaseAccess({ ...company, subject_organization_id: 'npo' }, org, opts), 'NONE')
assert.equal(supporterCaseAccess({ ...company, owner_user_id: 'helper' }, person, opts), 'NONE')
// 受付が終わった相談は、関わった人だけ
assert.equal(supporterCaseAccess({ ...base, status: 'RESOLVED' }, org, opts), 'NONE')
assert.equal(supporterCaseAccess({ ...base, status: 'RESOLVED' }, org, { ...opts, involved: true }), 'FULL')
assert.equal(supporterCaseAccess({ ...base, visibility: 'UNLISTED' }, org, opts), 'NONE')
// 申し出: 個人は電話番号の確認が要る。申し出済み・受付終了は不可
assert.equal(canOffer(company, person, { alreadyOffered: false, phoneVerified: false, requireMfaForSensitive: true }), false)
assert.equal(canOffer(company, person, { alreadyOffered: false, phoneVerified: true, requireMfaForSensitive: true }), true)
assert.equal(canOffer(base, org, { alreadyOffered: true, requireMfaForSensitive: true }), false)
assert.equal(canOffer({ ...base, status: 'RESOLVED' }, org, { alreadyOffered: false, requireMfaForSensitive: true }), false)
assert.equal(canOffer({ ...base, is_sensitive: true }, org, { alreadyOffered: false, requireMfaForSensitive: true }), false)
// 申し出られない理由(画面の案内の出し分け)
assert.equal(offerBlock(company, person, { alreadyOffered: false, phoneVerified: false, requireMfaForSensitive: true }), 'PHONE_REQUIRED')
assert.equal(offerBlock(company, person, { alreadyOffered: false, phoneVerified: true, requireMfaForSensitive: true }), null)
assert.equal(offerBlock(base, org, { alreadyOffered: true, requireMfaForSensitive: true }), 'ALREADY_OFFERED')
assert.equal(offerBlock({ ...base, status: 'RESOLVED' }, org, { alreadyOffered: false, requireMfaForSensitive: true }), 'CLOSED')
assert.equal(offerBlock({ ...base, is_sensitive: true }, org, { alreadyOffered: false, requireMfaForSensitive: true }), 'MFA_REQUIRED')
assert.equal(offerBlock(base, { ...org, organizationApproved: false }, { alreadyOffered: false, requireMfaForSensitive: true }), 'NOT_VISIBLE')
// 個人の支え手に見えない相談(機微)は、電話番号より先に「見えない」を返す(電話番号を確かめても申し出られないため)
assert.equal(offerBlock({ ...company, is_sensitive: true }, person, { alreadyOffered: false, phoneVerified: false, requireMfaForSensitive: true }), 'NOT_VISIBLE')

// ---- 引き継ぎコード(10 字・XXXXX-XXXXX。240 以上のバイトは捨てて偏りを出さない)
const code = formatHandoverCode(new Uint8Array([0, 1, 2, 3, 4, 250, 29, 99, 5, 6, 7]))
assert.match(code, /^[2-9A-Z]{5}-[2-9A-Z]{5}$/)
assert.equal(code, '23456-ZB789')
assert.ok(![...'01OILU'].some((ch) => HANDOVER_ALPHABET.includes(ch)))
assert.equal(normalizeHandoverInput('23456 zb789'), '23456-ZB789')
assert.equal(normalizeHandoverInput('23456ZB789'), '23456-ZB789')
assert.equal(normalizeHandoverInput('23456-ZB78O'), null) // O は使っていない
assert.equal(normalizeHandoverInput('234-56Z'), null) // 6 字の古い形は受けない
assert.throws(() => formatHandoverCode(new Uint8Array(9)))
assert.throws(() => formatHandoverCode(new Uint8Array(20).fill(255))) // 使える値がない

console.log('domain: ok')

// ---- 相談の受付
import('../../src/lib/domain/intake').then(({ assessIntake, canConsultAs, caseBodyForAi, caseTitle, deriveUrgency, indicatorLabelKey, optionsFor, provisionalTitle, raiseWithAi, sanitizeEntryCode, sanitizeSelection }) => {
  assert.equal(optionsFor('PERSON').length, 115)
  assert.ok(optionsFor('COMPANY').length > 0 && optionsFor('COMMUNITY').length > 0)
  // 主体の選択肢にない番号・重複は落とし、3つで切る
  assert.deepEqual(sanitizeSelection('PERSON', ['1.1.1', '1.1.1', 'x', '11.1.1', '2.1.1', '3.4.2']), ['1.1.1', '11.1.1', '2.1.1'])
  const companyFirst = optionsFor('COMPANY')[0].id
  assert.deepEqual(sanitizeSelection('PERSON', [companyFirst]).length <= 1, true)
  assert.deepEqual(sanitizeSelection('COMPANY', [companyFirst]), [companyFirst])
  // 緊急(#133): 書いた言葉が下限。AI の判定と、AI が選んだ指標の緊急の印は上げるだけ
  const aiNone = { ok: true as const, indicatorIds: [] as string[], urgent: false, sensitive: false }
  const assess = (over: Partial<Parameters<typeof assessIntake>[0]>) => assessIntake({ subject: 'PERSON', text: 'x', personIsMinor: false, organizationPopulation: null, ai: aiNone, ...over })
  assert.equal(assess({ text: 'もう死にたい' }).urgency, 'High')
  assert.equal(assess({ text: 'quiero morir' }).urgency, 'High')
  assert.equal(assess({ text: 'もう死にたい', ai: { ok: false } }).urgency, 'High') // AI が使えなくても言葉の判定は効く
  assert.equal(assess({ text: 'お金がない', ai: { ok: true, indicatorIds: ['1.1.1'], urgent: false, sensitive: false } }).urgency, 'Medium')
  assert.equal(assess({ text: 'お金がない', ai: { ok: true, indicatorIds: ['3.4.2'], urgent: false, sensitive: false } }).urgency, 'High') // AI が選んだ指標の緊急の印
  assert.equal(assess({ text: 'お金がない', ai: { ok: true, indicatorIds: [], urgent: true, sensitive: false } }).urgency, 'High') // AI の判定
  assert.equal(assess({ text: 'お金がない', ai: { ok: false } }).urgency, 'Medium') // AI が使えないときの緊急度は言葉の判定のまま
  assert.equal(deriveUrgency({ urgentWords: true, aiUrgent: false, urgentIndicator: false }), 'High')
  assert.equal(deriveUrgency({ urgentWords: false, aiUrgent: false, urgentIndicator: false }), 'Medium')
  // 分類に使う指標は AI が選んだもののうち、その主体の選択肢にあるものだけ・3つまで。AI が使えなければ空
  assert.deepEqual(assess({ ai: { ok: true, indicatorIds: ['1.1.1', 'x', '1.1.1', '2.1.1', '11.1.1', '3.4.2'], urgent: false, sensitive: false } }).indicatorIds, ['1.1.1', '2.1.1', '11.1.1'])
  assert.deepEqual(assess({ ai: { ok: false } }).indicatorIds, [])
  // 機微: 書いた言葉と18歳未満が下限・AI が使えなければ機微
  assert.deepEqual(assess({ text: 'もう死にたい' }).sensitiveReasons, ['WORDS'])
  assert.equal(assess({ ai: { ok: false } }).isSensitive, true)
  assert.deepEqual(assess({ ai: { ok: false } }).sensitiveReasons, ['AI_UNAVAILABLE'])
  assert.equal(assess({ ai: { ok: true, indicatorIds: ['1.1.1'], urgent: false, sensitive: false } }).isSensitive, false)
  assert.deepEqual(assess({ ai: { ok: true, indicatorIds: ['16.2.1'], urgent: false, sensitive: false } }).sensitiveReasons, ['INDICATOR'])
  // 18歳未満は機微。会社の相談では担当者の年齢を使わない
  const minor = assess({ personIsMinor: true })
  assert.equal(minor.isMinor, true)
  assert.equal(minor.isSensitive, true)
  const company = assess({ subject: 'COMPANY', personIsMinor: true, organizationPopulation: 120, ai: { ok: true, indicatorIds: [companyFirst], urgent: false, sensitive: false } })
  assert.equal(company.isMinor, false)
  assert.equal(company.isSensitive, false)
  assert.deepEqual(company.indicatorIds, [companyFirst])
  // 会社の相談に個人の選択肢の番号が返ってきても使わない
  assert.deepEqual(assess({ subject: 'COMPANY', ai: { ok: true, indicatorIds: ['1.1.1'], urgent: false, sensitive: false } }).indicatorIds.includes('1.1.1'), optionsFor('COMPANY').some((o) => o.id === '1.1.1'))
  // 対象の人数: 個人は 1、会社・地域は登録した人数(なければ 1)
  assert.equal(company.affectedPopulation, 120)
  assert.equal(assess({ subject: 'COMMUNITY' }).affectedPopulation, 1)
  assert.equal(assess({ organizationPopulation: 999 }).affectedPopulation, 1)
  // あとで分類し直す: 上げるだけ。分類に使う指標はまだないときだけ AI のものにする
  const raisedUp = raiseWithAi({ subject: 'PERSON', currentIndicatorIds: [], urgency: 'Medium', reasons: ['AI_UNAVAILABLE'], ai: { indicatorIds: ['3.4.2', 'x'], urgent: false, sensitive: false } })
  assert.deepEqual(raisedUp.indicatorIds, ['3.4.2'])
  assert.equal(raisedUp.urgency, 'High')
  assert.deepEqual(raisedUp.sensitiveReasons, ['INDICATOR', 'AI_UNAVAILABLE'])
  const kept = raiseWithAi({ subject: 'PERSON', currentIndicatorIds: ['1.1.1'], urgency: 'High', reasons: ['WORDS'], ai: { indicatorIds: ['2.1.1'], urgent: false, sensitive: false } })
  assert.deepEqual(kept.indicatorIds, ['1.1.1']) // 本人が選んだ v2 の初めの相談は、本人の選んだものを残す
  assert.deepEqual(kept.aiIndicatorIds, ['2.1.1'])
  assert.equal(kept.urgency, 'High') // 下げない
  assert.equal(kept.isSensitive, true)
  // 会社として相談できるのは会社、地域として相談できるのは自治体と地域団体
  assert.equal(canConsultAs('COMPANY', 'COMPANY'), true)
  assert.equal(canConsultAs('COMPANY', 'NPO'), false)
  assert.equal(canConsultAs('COMMUNITY', 'MUNICIPALITY'), true)
  assert.equal(canConsultAs('COMMUNITY', 'COMMUNITY'), true)
  assert.equal(canConsultAs('COMMUNITY', 'COMPANY'), false)
  // 仮の題
  assert.equal(provisionalTitle('PERSON', ['11.1.1'], '本文'), '安全に暮らせる住まいがない')
  assert.equal(provisionalTitle('PERSON', [], 'あ'.repeat(50)).length, 41)
  // 選択肢の訳のキー: 個人は indicator、会社・地域は orgIndicator.<主体>。国と、主体にない番号は訳を引かない
  assert.equal(indicatorLabelKey('PERSON', '11.1.1'), 'indicator.11_1_1')
  assert.equal(indicatorLabelKey('COMPANY', '10.4.1'), 'orgIndicator.COMPANY.10_4_1')
  assert.equal(indicatorLabelKey('COMMUNITY', '6.3.2'), 'orgIndicator.COMMUNITY.6_3_2')
  assert.equal(indicatorLabelKey('PERSON', '99.9.9'), null)
  assert.equal(indicatorLabelKey('NATION', optionsFor('NATION')[0].id), null)
  // 相談した側の題: 日本語の画面は保存した題、ほかの言語は選んだ1つ目の訳か、本人の言葉の書き出し
  const titleInput = { savedTitle: '危険な地域に住んでいる', firstIndicatorLabel: 'I live in a dangerous area', ownWords: 'Help us' }
  assert.equal(caseTitle({ ...titleInput, locale: 'ja' }), '危険な地域に住んでいる')
  assert.equal(caseTitle({ ...titleInput, locale: 'en' }), 'I live in a dangerous area')
  assert.equal(caseTitle({ ...titleInput, locale: 'es', firstIndicatorLabel: null }), 'Help us')
  assert.equal(caseTitle({ ...titleInput, locale: 'en', firstIndicatorLabel: null, ownWords: 'a'.repeat(50) }).length, 41)
  assert.equal(caseTitle({ ...titleInput, locale: 'en', firstIndicatorLabel: null, ownWords: null }), '危険な地域に住んでいる')
  // AI に渡す相談文の並び(本文 → いつから → どうしたいか)。空の欄は行ごと省く
  assert.equal(caseBodyForAi({ description: ' 家賃が払えない ', since: '3か月前', wish: ' 住み続けたい ' }), '家賃が払えない\nいつから: 3か月前\nどうしたいか: 住み続けたい')
  assert.equal(caseBodyForAi({ description: '家賃が払えない', since: '  ', wish: null }), '家賃が払えない')
  assert.equal(caseBodyForAi({ description: null, wish: '住み続けたい' }), 'どうしたいか: 住み続けたい')
  // 相談所コード
  assert.equal(sanitizeEntryCode('shop-01'), 'shop-01')
  assert.equal(sanitizeEntryCode('<script>'), null)
  console.log('domain intake: ok')
})

// ---- 待つあいだの近くの窓口(だれの相談か)
import('../../src/lib/domain/referrals').then(({ fitsAudience, referralAudience }) => {
  const person = referralAudience('PERSON')
  const company = referralAudience('COMPANY')
  // 個人の相談には事業者の窓口を出さず、会社の相談には事業者の窓口だけを出す
  assert.equal(fitsAudience(['GENERAL_CONSULTATION_HOTLINE'], person), true)
  assert.equal(fitsAudience(['TRADE_DISPUTE_HOTLINE'], person), false)
  assert.equal(fitsAudience(['YOROZU_SUPPORT_CENTER'], person), false)
  assert.equal(fitsAudience(['GENERAL_CONSULTATION_HOTLINE'], company), false)
  assert.equal(fitsAudience(['HUMAN_RIGHTS_HOTLINE'], company), false)
  assert.equal(fitsAudience(['NPO'], company), false)
  assert.equal(fitsAudience(['YOROZU_SUPPORT_CENTER'], company), true)
  assert.equal(fitsAudience(['IP_SUPPORT_HOTLINE'], company), true)
  // directory-data#4 で足した窓口(#193): 事業者だけの窓口は会社だけ、労働局と在留の窓口は個人と会社の両方
  for (const t of ['BUSINESS_SUCCESSION_SUPPORT_CENTER', 'SME_REVITALIZATION_COUNCIL', 'POLICE_CYBER_BUSINESS_WINDOW', 'IPA_CYBERSECURITY_BUSINESS_WINDOW']) {
    assert.equal(fitsAudience([t], company), true, t)
    assert.equal(fitsAudience([t], person), false, t)
  }
  for (const t of ['GENERAL_LABOR_CONSULTATION_CORNER', 'IMMIGRATION_INFORMATION_HOTLINE']) {
    assert.equal(fitsAudience([t], company), true, t)
    assert.equal(fitsAudience([t], person), true, t)
  }
  // 地域・国の相談には自治体でない窓口を出さない(地域の相談に合う公害苦情相談窓口は、地域の公的な窓口として localGovWindows.ts で扱う)
  assert.equal(referralAudience('COMMUNITY').kind, 'none')
  assert.equal(fitsAudience(['PREFECTURAL_SOCIAL_WELFARE_COUNCIL'], referralAudience('COMMUNITY')), false)
  assert.equal(referralAudience('NATION').kind, 'none')
  console.log('domain referrals: ok')
})
