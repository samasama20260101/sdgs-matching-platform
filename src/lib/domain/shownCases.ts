// 社会貢献の記録で、中身(困りごと・「ありがとう」の言葉・日付)を出してよい相談を決める。画面の一覧・言葉ごとの数・証明書・公開ページは、すべてこの答えを使う。
// 出し方が 1 か所でも違うと、件数の差から、伏せた相談の中身や、伏せた理由が分かる。
//   伏せる: 相談者が退会した・命や暴力などの相談・18歳未満の人の相談・機微の指標が付いた相談。どれも、そうでないと確かめられないものを含む
//   伏せる相談は、付いている指標をすべて伏せる(機微の番号だけを外すと、残った番号から分かる)。件数・「ありがとう」の回数には入れる
import { urgentCodes } from './intake'
import { latestCodes, type ContributionRow } from './score'
import { isSensitiveIndicator } from './sensitivity'

export type CaseFlags = { id: string; is_sensitive: boolean | null; is_minor: boolean | null; consultee_withdrawn_at: string | null }

// rows は新しい順。confirmed = その人の記録に指標の行がない相談(「ありがとう」だけが付いた)の、確定した指標
export function shownCases(rows: readonly ContributionRow[], cases: readonly CaseFlags[], confirmed: ReadonlyMap<string, string[]> = new Map()): Set<string> {
  const urgent = urgentCodes()
  const latest = latestCodes(rows)
  return new Set(cases.filter((c) => {
    const codes = latest.get(c.id) ?? confirmed.get(c.id)
    return c.is_sensitive === false && c.is_minor === false && c.consultee_withdrawn_at === null && codes !== undefined && !codes.some((code) => isSensitiveIndicator(code, urgent))
  }).map((c) => c.id))
}
