// 相談の提案に会社を添える決まり(#207。純粋関数)。会社を出してよい相談・何社まで・並べ方。
// 会社は推薦ではない。命・暴力・病気・介護・子ども・借金・法律の困りごとには出さない。
// AI が間違えても出ないように、決まり(companyEligible)で止める。種類を選ぶ前と、画面を開くたびの両方で見るので、
// あとから緊急・機微に上がった相談や、運営が指標の仕分けで困りごとを足した相談からは、出ていた会社も消える。
// このほかに、種類を選ぶ AI が NONE を選ぶ(chooseCompanyService.ts)・そうした種類を一覧に持たない(companyServices.ts)でも止まる
import { createHash } from 'node:crypto'
import { optionsFor, type SubjectType } from './intake'
import { SUGGESTION_COUNT } from './suggestions'
import { consulteeWithdrew } from './visibility'
import { NATIONWIDE, isPrefectureCode } from './companyServices'

export type CompanyCase = {
  status: string
  subject_type: string
  owner_user_id: string | null
  proxy_organization_id: string | null
  region_country: string | null
  region_code: string | null
  urgency: string | null
  is_sensitive: boolean | null
  is_minor: boolean | null
  consultee_withdrawn_at: string | null
  intake_qna: { indicators?: string[] } | null
}

// 個人の相談で、会社に頼めば片付くことがある困りごと。付いている番号がすべてこの中にあるときだけ、会社を出す。
// お金・食べ物・健康・子ども・仕事・差別・暴力・法律がからむ番号は入れない。言葉は当てはまりそうでも、裏にそうした事情があることの多い
// 7.1.1(電気が使えない)・11.1.1(安全に暮らせる住まいがない)・3.9.1(家の中の空気)・5.b.1(自分の携帯電話がない)・16.1.4(危険な地域)も入れない
export const PERSON_COMPANY_INDICATORS: ReadonlySet<string> = new Set([
  '4.4.1', // スマホやパソコンの操作が難しく、オンラインでの手続きができない
  '6.1.1', // 家の水道や井戸の水が安全ではない
  '6.2.1', // 自宅にトイレがない、または壊れている
  '9.1.1', // 近くに一年中通れる道路がなく、日常の移動に支障がある
  '9.c.1', // 自宅が携帯電話の通信圏外
  '11.2.1', // 近くに公共交通機関がない
  '17.6.1', // 自宅でインターネットを利用できない
  '17.8.1', // インターネットが使えない
])

// 会社・地域の相談で、会社を出さない困りごと。人の命と健康・暴力・差別と人権・子ども・借金・違法な行いにかかわる番号
export const NO_COMPANY_INDICATORS: Readonly<Record<'COMPANY' | 'COMMUNITY', ReadonlySet<string>>> = {
  COMPANY: new Set([
    '1.a.2', // 教育・医療・福祉の予算
    '3.b.2', // 医薬品の研究や保健活動
    '5.5.2', // 女性の登用
    '8.7.1', // 児童労働
    '8.8.1', // 職場の事故やけが
    '9.3.2', // 融資
    '11.5.3', // 災害で医療・教育・水道などを続けられない
    '16.4.1', // 違法な資金移動
    '16.a.1', // 人権侵害
    '17.4.1', // 対外債務
  ]),
  COMMUNITY: new Set([
    '3.d.1', // 感染症などの健康危機
    '11.5.3', // 災害で基本サービスが止まっている
    '16.a.1', // 人権課題
    '17.3.2', // 家族への送金が滞っている
  ]),
}

// 相談に付いている指標の記録(case_indicators)
export type CaseIndicator = { indicator_code: string; status: string }

// 相談に付いている困りごと: 届けたとき・書き足したときの分類と、指標の仕分けで足した・確定したもの。運営が外したものは数えない
export function attachedIndicators(classified: readonly string[], decided: readonly CaseIndicator[]): string[] {
  const kept = decided.filter((d) => d.status !== 'REJECTED').map((d) => d.indicator_code)
  const rejected = new Set(decided.filter((d) => d.status === 'REJECTED').map((d) => d.indicator_code))
  return [...new Set([...kept, ...classified.filter((code) => !rejected.has(code))])]
}

function indicatorsAllow(subject: SubjectType, codes: readonly string[]): boolean {
  if (subject === 'NATION') return false
  if (subject === 'PERSON') return codes.length > 0 && codes.every((code) => PERSON_COMPANY_INDICATORS.has(code))
  // 会社・地域の相談は、当てはまる困りごとの無いもの(ホームページを作りたいなど)が多いので、番号が無くても出す。知らない番号が付いていれば出さない
  const known = new Set(optionsFor(subject).map((o) => o.id))
  return codes.every((code) => known.has(code) && !NO_COMPANY_INDICATORS[subject].has(code))
}

export function companyEligible(c: CompanyCase, decided: readonly CaseIndicator[]): boolean {
  return c.status === 'OPEN'
    && ['PERSON', 'COMPANY', 'COMMUNITY'].includes(c.subject_type)
    && (c.region_country ?? 'JP') === 'JP'
    && isPrefectureCode(c.region_code)
    && c.urgency !== 'High'
    && c.is_sensitive === false
    && c.is_minor === false
    && !consulteeWithdrew(c)
    // 代理で登録し、本人がまだ引き継いでいない相談。画面を開くのは代理の団体の人なので出さない
    && !(c.proxy_organization_id !== null && c.owner_user_id === null)
    && indicatorsAllow(c.subject_type as SubjectType, attachedIndicators(c.intake_qna?.indicators ?? [], decided))
}

// 都道府県の会社を先、全国の会社をあとにする。その中の順は、相談と会社の組み合わせから決まる。
// 相談ごとに順が変わるので同じ会社に偏らず、同じ相談では画面を開き直しても、ほかの会社が一覧から消えても変わらない
export function orderCompanies<T extends { area_code: string; corporate_number: string }>(caseId: string, companies: readonly T[]): T[] {
  const place = (c: T) => createHash('sha256').update(`${caseId}:${c.corporate_number}`).digest('hex')
  return companies
    .map((company) => ({ company, last: company.area_code === NATIONWIDE ? 1 : 0, place: place(company) }))
    .sort((a, b) => a.last - b.last || (a.place < b.place ? -1 : 1))
    .map((x) => x.company)
    // 都道府県と全国の両方に載っている会社は 1 度だけ
    .filter((c, i, all) => all.findIndex((x) => x.corporate_number === c.corporate_number) === i)
}

// 団体と窓口に会社を足して、合わせて 3 つまでにする。会社は 1 社まで、団体と窓口が 1 つ以下のときだけ 2 社まで。
// 団体が 3 つあるときは、後ろの団体を 1 つ出さずに会社を入れる。
// kept(前に画面に出した団体と、「運営から伝えてもらう」を選んだ団体)は外さない。外せる団体がなければ会社を出さない
export function placeCompanies<T extends { id: string }, C>(organizations: readonly T[], kept: ReadonlySet<string>, ordered: readonly C[]): { organizations: T[]; companies: C[] } {
  const companies = ordered.slice(0, organizations.length <= 1 ? 2 : 1)
  const over = organizations.length + companies.length - SUGGESTION_COUNT
  if (companies.length === 0 || over <= 0) return { organizations: [...organizations], companies }
  const dropped = organizations.filter((o) => !kept.has(o.id)).slice(-over).map((o) => o.id)
  if (dropped.length < over) return { organizations: [...organizations], companies: [] }
  return { organizations: organizations.filter((o) => !dropped.includes(o.id)), companies }
}
