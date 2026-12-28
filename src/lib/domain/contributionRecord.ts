// 社会貢献の記録を、本人のほかの人に見せるときの中身(証明書と、公開ページ)。何を載せるかは、このファイルだけで決める。
//   載せる: 解決に関わった相談の数・ありがとうの数・指標ごとの数・手伝いに参加した回数。証明だけ、立場ごとの数と、最初と最後に解決した(手伝いが確定した)年月
//   載せない: 名前・呼び名・利用者の番号・相談の番号・日・1 件ずつの記録・手伝った団体の名前。証明の所属の団体の名前は、本人が選んだときだけ画面が出す
//   指標ごとの数から除く: 命や暴力などに関わる指標と、伏せる相談(機微・18歳未満)に付いた指標のすべて。
//     前者は、周りの人が相談者に気づくおそれがあるため。後者は、2段階認証の前には本人にも見せない決まり(visibility.ts)とそろえるため
//   件数には、除いた分も入れる(合わないことがあると書き添える)
// 名前と発行者の決まりは、2026-12-28 の時点で代表に確かめる前の案。変えるときに直すのは、ここと messages の support.record だけ。
//   - 証明の発行者は会社の名前(RECORD_ISSUER)
//   - 公開ページに名前を出さない(PublicRecord に名前の項目を作らない)
import { indicatorLabelKey, urgentCodes } from './intake'
import { todayInTokyo } from './age'
import { helpedRows, summarizeContributions, type ContributionRow } from './score'
import { isSensitiveIndicator } from './sensitivity'

const RECORD_ISSUER: Record<string, string> = { ja: '合同会社ｓａｍａｓａｍａ' }
// 日本語のほかは、画面の下に出している会社の英語の名前
export const recordIssuer = (locale: string): string => RECORD_ISSUER[locale] ?? 'samasama, LLC'

// 相談の機微の印(sensitivity.ts)には入っていないが、ほかの人に見せる記録には載せない指標
const NOT_SHARED: readonly string[] = [
  '8.7.1', // 15歳未満の労働
  '11.7.2', // 望まない性的な言動
  '3.3.2', '3.d.2', // 感染症(HIV・B型肝炎は機微の一覧にある)
]

// 指標の文言のキー(messages の sdgs)。記録は番号だけを持ち、どの種類の相談のものか分からないので、個人・会社・地域の順に探す
export function recordLabelKey(code: string): string | null {
  return indicatorLabelKey('PERSON', code) ?? indicatorLabelKey('COMPANY', code) ?? indicatorLabelKey('COMMUNITY', code)
}

// 公開ページの URL に使う番号(128 ビットの乱数を base64url にした 22 文字。DB の CHECK と同じ)
export const isRecordToken = (value: string): boolean => /^[A-Za-z0-9_-]{22}$/.test(value)
export const recordPath = (token: string): string => `/records/${token}`

export type OwnRow = ContributionRow & { organization_id: string | null }

export type PublicRecord = {
  resolvedCases: number
  thanks: number
  // 手伝いに参加した回数(#242)。解決した相談の数には足さない。0 のときは画面に出さない
  helped: number
  indicators: { code: string; count: number }[]
}

export type CertificateRecord = PublicRecord & {
  individual: number
  // 多い順。name は、団体の名前が分からないとき null
  organizations: { name: string | null; count: number }[]
  // 'YYYY-MM'(日本時間)
  from: string
  to: string
}

// openCaseIds にない相談の指標を外す(件数は変えない)。相談が分からない行も外す
export function hideIndicators(rows: readonly OwnRow[], openCaseIds: ReadonlySet<string>): OwnRow[] {
  return rows.map((r) => (r.case_id && openCaseIds.has(r.case_id) ? r : { ...r, indicator_codes: [] }))
}

// rows は新しい順。openCaseIds = 伏せる相談(機微・18歳未満)でないと確かめた相談
export function publicRecord(rows: readonly OwnRow[], openCaseIds: ReadonlySet<string>): PublicRecord {
  const { resolvedCases, thanks, byIndicator } = summarizeContributions(hideIndicators(rows, openCaseIds), new Date())
  const urgent = urgentCodes()
  const indicators = Object.entries(byIndicator)
    // 選択肢の一覧にない番号は、機微かどうか分からないので出さない
    .filter(([code]) => recordLabelKey(code) !== null && !isSensitiveIndicator(code, urgent) && !NOT_SHARED.includes(code))
    .map(([code, count]) => ({ code, count }))
    // 記録の順(新しい順)のまま出すと、いちばん新しい相談の分野が分かる
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code, 'en', { numeric: true }))
  return { resolvedCases, thanks, helped: helpedRows(rows).length, indicators }
}

// 公開や証明ができる記録があるか。解決した相談か、手伝いが 1 つでもあればよい
export const hasRecord = (r: Pick<PublicRecord, 'resolvedCases' | 'helped'>): boolean => r.resolvedCases > 0 || r.helped > 0

// 解決した記録も手伝いの記録もないときは null(証明を作れない)
export function certificateRecord(rows: readonly OwnRow[], openCaseIds: ReadonlySet<string>, organizationName: ReadonlyMap<string, string>): CertificateRecord | null {
  // 1 人の 1 つの相談に、解決の行は 1 つだけ(DB の一意の索引)。相談が分からない行は、件数と同じく数えない
  const resolved = rows.filter((r) => r.kind === 'RESOLVED' && r.case_id)
  const shown = publicRecord(rows, openCaseIds)
  if (!hasRecord(shown)) return null
  const months = [...resolved, ...helpedRows(rows)].map((r) => todayInTokyo(new Date(r.created_at)).slice(0, 7)).sort()
  const byOrganization = new Map<string, number>()
  for (const r of resolved) if (r.organization_id) byOrganization.set(r.organization_id, (byOrganization.get(r.organization_id) ?? 0) + 1)
  return {
    ...shown,
    individual: resolved.filter((r) => !r.organization_id).length,
    organizations: [...byOrganization].map(([id, count]) => ({ name: organizationName.get(id) ?? null, count }))
      .sort((a, b) => b.count - a.count || (a.name ?? '').localeCompare(b.name ?? '')),
    from: months[0],
    to: months[months.length - 1],
  }
}
