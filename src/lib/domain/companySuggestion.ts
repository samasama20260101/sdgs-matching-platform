// 相談の提案に会社を添える決まり(#207。純粋関数)。会社を出してよい相談・何社まで・並べ方。
// 会社は推薦ではない。命・暴力・病気・介護・子ども・借金・法律の困りごとには出さない。止める所は 3 つ:
//   1. companyEligible(緊急・機微・18歳未満と、下の大項目)。種類を選ぶ前と、画面を開くたびの両方で見るので、あとから緊急・機微に上がった相談からは消える
//   2. 種類を選ぶ AI が NONE を選ぶ(chooseCompanyService.ts)
//   3. そうした種類を一覧に持たない(companyServices.ts)
import { createHash } from 'node:crypto'
import { SUGGESTION_COUNT, goalsOf } from './suggestions'
import { consulteeWithdrew } from './visibility'
import { NATIONWIDE, isPrefectureCode } from './companyServices'

export type CompanyCase = {
  status: string
  subject_type: string
  region_country: string | null
  region_code: string | null
  urgency: string | null
  is_sensitive: boolean | null
  is_minor: boolean | null
  consultee_withdrawn_at: string | null
  intake_qna: { indicators?: string[] } | null
}

// 個人の相談で、AI が選んだ困りごとがこの大項目(貧困・食事・健康・ジェンダー・不平等・平和と公正)なら、会社を出さない。
// お金・病気・介護・暴力・いじめ・もめごとが入る大項目で、サービスの買い物で済む話ではないため
const NO_COMPANY_GOALS = new Set([1, 2, 3, 5, 10, 16])

export function companyEligible(c: CompanyCase): boolean {
  return c.status === 'OPEN'
    && ['PERSON', 'COMPANY', 'COMMUNITY'].includes(c.subject_type)
    && (c.region_country ?? 'JP') === 'JP'
    && isPrefectureCode(c.region_code)
    && c.urgency !== 'High'
    && c.is_sensitive === false
    && c.is_minor === false
    && !consulteeWithdrew(c)
    && !(c.subject_type === 'PERSON' && goalsOf(c.intake_qna?.indicators ?? []).some((goal) => NO_COMPANY_GOALS.has(goal)))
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
// 団体が 3 つあるときは、後ろの団体を 1 つ出さずに会社を入れる。「運営から伝えてもらう」を選んだ団体は外さず、外せる団体がなければ会社を出さない
export function placeCompanies<T extends { id: string }, C>(organizations: readonly T[], asked: ReadonlySet<string>, ordered: readonly C[]): { organizations: T[]; companies: C[] } {
  const companies = ordered.slice(0, organizations.length <= 1 ? 2 : 1)
  const over = organizations.length + companies.length - SUGGESTION_COUNT
  if (companies.length === 0 || over <= 0) return { organizations: [...organizations], companies }
  const dropped = organizations.filter((o) => !asked.has(o.id)).slice(-over).map((o) => o.id)
  if (dropped.length < over) return { organizations: [...organizations], companies: [] }
  return { organizations: organizations.filter((o) => !dropped.includes(o.id)), companies }
}
