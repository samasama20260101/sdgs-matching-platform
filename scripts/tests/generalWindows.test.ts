// 提案が 0 件のときに出す、分野を問わない窓口(#193)の選び方。実行: npm run test:units
// 個人 = 市区町村の福祉の総合相談窓口(無ければ社会福祉協議会)・会社 = 都道府県のよろず支援拠点・地域 = 市区町村の社会福祉協議会。
// 市区町村が分からない(個人・地域)・日本の外の相談には出さない。地区ごとの窓口・政令市のほかの区の窓口は出さない
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GENERAL_WINDOW_RULES, generalWindowMessageKey, generalWindowRule, pickGeneralWindow, type GeneralWindowCandidate, type GeneralWindowCase } from '../../src/lib/domain/generalWindows'

const win = (id: string, categories: string[], over: Partial<GeneralWindowCandidate> = {}): GeneralWindowCandidate => ({
  id,
  kind: 'PUBLIC_WINDOW',
  categories,
  name: `那覇市 ${categories[0]}`,
  prefectureCode: 'JP-47',
  localGovCode: '472018',
  serviceScope: 'MUNICIPALITY',
  serviceCodes: ['472018'],
  ...over,
})
const naha: GeneralWindowCase = { subject: 'PERSON', regionCountry: 'JP', regionCode: 'JP-47', municipalityCodes: ['472018'] }
const pick = (cands: GeneralWindowCandidate[], k: GeneralWindowCase) => pickGeneralWindow(cands, k)?.candidate.id ?? null

// 出すかどうか
assert.deepEqual(generalWindowRule(naha)?.categories, ['COMPREHENSIVE_WELFARE_CONSULTATION', 'MUNICIPAL_SOCIAL_WELFARE_COUNCIL'])
assert.equal(generalWindowRule({ ...naha, municipalityCodes: [] }), null)
assert.equal(generalWindowRule({ ...naha, municipalityCodes: undefined }), null)
assert.equal(generalWindowRule({ ...naha, regionCountry: 'US' }), null)
assert.equal(generalWindowRule({ ...naha, regionCode: null }), null)
assert.equal(generalWindowRule({ ...naha, regionCode: 'JP-47) or (1=1' }), null)
assert.equal(generalWindowRule({ ...naha, subject: 'NATION' }), null)
assert.deepEqual(generalWindowRule({ ...naha, subject: 'COMMUNITY' })?.categories, ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'])
// 会社はよろず支援拠点が都道府県ごとなので、市区町村が分からなくても都道府県が分かれば出す
assert.equal(generalWindowRule({ ...naha, subject: 'COMPANY', municipalityCodes: [] })?.scope, 'PREFECTURE')
assert.equal(generalWindowRule({ ...naha, subject: 'COMPANY', regionCountry: 'BR' }), null)

// 個人: 福祉の総合相談窓口があればそれ、無ければ社会福祉協議会
const comprehensive = win('cw', ['COMPREHENSIVE_WELFARE_CONSULTATION'])
const council = win('sc', ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'])
assert.equal(pick([council, comprehensive], naha), 'cw')
assert.equal(pickGeneralWindow([council, comprehensive], naha)?.type, 'COMPREHENSIVE_WELFARE_CONSULTATION')
assert.equal(pick([council], naha), 'sc')
assert.equal(pickGeneralWindow([council], naha)?.type, 'MUNICIPAL_SOCIAL_WELFARE_COUNCIL')
// ほかの種類(地域包括支援センターなど)・民間の団体・全国の電話窓口は出さない
assert.equal(pick([win('cg', ['COMMUNITY_GENERAL_SUPPORT_CENTER'])], naha), null)
assert.equal(pick([{ ...comprehensive, kind: 'ORGANIZATION' }], naha), null)
assert.equal(pick([{ ...comprehensive, kind: 'NATIONAL_HOTLINE', serviceScope: 'NATIONWIDE' }], naha), null)
// 地区ごとの窓口は出さない(相談者の地区が分からない。#173)。那覇の地域包括支援センターがすべて地区ごとだった件と同じ
assert.equal(pick([{ ...comprehensive, serviceScope: 'DISTRICT' }], naha), null)
assert.equal(pick([{ ...comprehensive, serviceScope: 'DISTRICT' }, council], naha), 'sc')
// 都道府県の窓口・ほかの市区町村の窓口は「相談者の市区町村の窓口」ではない
assert.equal(pick([{ ...comprehensive, serviceScope: 'PREFECTURE', serviceCodes: ['JP-47'], localGovCode: null }], naha), null)
assert.equal(pick([win('urasoe', ['COMPREHENSIVE_WELFARE_CONSULTATION'], { name: '浦添市 福祉の総合相談', localGovCode: '472085', serviceCodes: ['472085'] })], naha), null)
// 建物が那覇市にあっても、受け持ちがほかの村の窓口は出さない。同じ種類なら、支所より市の全体の窓口を先にする
assert.equal(pick([win('village', ['COMPREHENSIVE_WELFARE_CONSULTATION'], { name: '渡嘉敷村 福祉の総合相談', serviceCodes: ['473537'] })], naha), null)
assert.equal(pick([win('branch', ['COMPREHENSIVE_WELFARE_CONSULTATION'], { name: '真和志支所' }), { ...comprehensive, localGovCode: null }], naha), 'cw')
// 受け持ちが団体コードでだけ分かる窓口も出す
assert.equal(pick([{ ...comprehensive, serviceCodes: [] }], naha), 'cw')

// 市区町村が分からない・日本の外の相談には出さない(書き足すだけ)
assert.equal(pick([comprehensive, council], { ...naha, municipalityCodes: [] }), null)
assert.equal(pick([comprehensive, council], { ...naha, regionCountry: 'US' }), null)

// 政令市の区: 自分の区の窓口を市の窓口より先に。ほかの区の窓口は出さない。市そのものを選んだ人には区の窓口を出さない
const kohoku: GeneralWindowCase = {
  subject: 'PERSON',
  regionCountry: 'JP',
  regionCode: 'JP-14',
  municipalityCodes: ['141097', '141003'],
  wards: { own: { code: '141097', name: '港北区' }, others: [{ code: '141011', name: '鶴見区' }, { code: '141119', name: '港南区' }, { code: '141127', name: '南区' }] },
}
const yokohamaCouncil = win('city-sc', ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'], { name: '横浜市社会福祉協議会', prefectureCode: 'JP-14', localGovCode: '141003', serviceCodes: ['141003'] })
const kohokuCouncil = win('kohoku-sc', ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'], { name: '横浜市港北区社会福祉協議会', prefectureCode: 'JP-14', localGovCode: null, serviceCodes: ['141003'] })
const konanCouncil = win('konan-sc', ['MUNICIPAL_SOCIAL_WELFARE_COUNCIL'], { name: '横浜市港南区社会福祉協議会', prefectureCode: 'JP-14', localGovCode: null, serviceCodes: ['141003'] })
assert.equal(pick([yokohamaCouncil, konanCouncil, kohokuCouncil], kohoku), 'kohoku-sc')
assert.equal(pick([konanCouncil], kohoku), null)
assert.equal(pick([konanCouncil, yokohamaCouncil], kohoku), 'city-sc')
const yokohamaItself: GeneralWindowCase = { ...kohoku, municipalityCodes: ['141003'], wards: { own: null, others: [...kohoku.wards!.others, { code: '141097', name: '港北区' }] } }
assert.equal(pick([kohokuCouncil, konanCouncil, yokohamaCouncil], yokohamaItself), 'city-sc')
// 種類の優先が近さより先(市の福祉の総合相談窓口 > 自分の区の社会福祉協議会)
const yokohamaComprehensive = win('city-cw', ['COMPREHENSIVE_WELFARE_CONSULTATION'], { name: '横浜市 福祉の総合相談', prefectureCode: 'JP-14', localGovCode: '141003', serviceCodes: ['141003'] })
assert.equal(pick([kohokuCouncil, yokohamaComprehensive], kohoku), 'city-cw')

// 地域: 市区町村の社会福祉協議会だけ(福祉の総合相談窓口は出さない)
const community: GeneralWindowCase = { ...naha, subject: 'COMMUNITY' }
assert.equal(pick([comprehensive, council], community), 'sc')
assert.equal(pick([comprehensive], community), null)
assert.equal(pick([council], { ...community, municipalityCodes: [] }), null)

// 会社: 相談者の都道府県のよろず支援拠点。ほかの都道府県・全国・名前にほかの都道府県が入っているものは出さない
const company: GeneralWindowCase = { subject: 'COMPANY', regionCountry: 'JP', regionCode: 'JP-40', municipalityCodes: [] }
const fukuokaYorozu = win('y40', ['YOROZU_SUPPORT_CENTER'], { name: '福岡県よろず支援拠点', prefectureCode: 'JP-40', localGovCode: null, serviceScope: 'PREFECTURE', serviceCodes: ['JP-40'] })
const sagaYorozu = win('y41', ['YOROZU_SUPPORT_CENTER'], { name: '佐賀県よろず支援拠点', prefectureCode: 'JP-41', localGovCode: null, serviceScope: 'PREFECTURE', serviceCodes: ['JP-41'] })
assert.equal(pick([sagaYorozu, fukuokaYorozu], company), 'y40')
assert.equal(pickGeneralWindow([fukuokaYorozu], company)?.type, 'YOROZU_SUPPORT_CENTER')
assert.equal(pick([sagaYorozu], company), null)
assert.equal(pick([{ ...fukuokaYorozu, serviceScope: 'NATIONWIDE', prefectureCode: null, serviceCodes: [] }], company), null)
assert.equal(pick([{ ...sagaYorozu, serviceCodes: ['JP-40'], prefectureCode: null }], company), null)
// 会社の相談に、福祉の窓口や社会福祉協議会は出さない
assert.equal(pick([{ ...council, prefectureCode: 'JP-40', serviceScope: 'PREFECTURE', serviceCodes: ['JP-40'] }], company), null)
// 会社でも日本の外の相談には出さない
assert.equal(pick([fukuokaYorozu], { ...company, regionCountry: 'US' }), null)

// 札の説明の文言: 決まりにあるすべての主体と種類の組み合わせに、3 言語の文言がある
for (const locale of ['ja', 'en', 'es']) {
  const messages = JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}/consult.json`), 'utf8')) as { referrals: { general: Record<string, unknown> } }
  for (const [subject, rule] of Object.entries(GENERAL_WINDOW_RULES)) {
    for (const type of rule?.categories ?? []) {
      const [s, t] = generalWindowMessageKey(subject as 'PERSON', type).split('.')
      const text = (messages.referrals.general[s] as Record<string, string> | undefined)?.[t]
      assert.ok(typeof text === 'string' && text.length > 0, `${locale}: referrals.general.${s}.${t} がない`)
    }
  }
}

console.log('generalWindows: ok')
