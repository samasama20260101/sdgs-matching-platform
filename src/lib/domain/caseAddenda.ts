// 届けた相談への書き足し(#193、2026-12-09 岡本さん。純粋関数)。
// 相談に合う支援団体の提案が 0 件だったとき、相談者が「困っていること、いつからか、どうしたいか」を書き足せる。
//   - 追記だけで、元の文は変えない。届けたあとは直せない(DB の case_addenda。migrations/v2_22)
//   - 書き足せるのは、相談を決められる人(canDecide)が、受付中で提案を作り終えて 0 件の相談に対してだけ。
//     書き足したあとも 0 件なら、上限の回数までまた書き足せる
//   - 書き足したら、元の文と合わせて分類し直し(緊急・機微は上げる方向だけ。intake.ts の raiseWithAddendum)、提案を作り直す
//   - 書き足しは、相談の本文と同じく、相談を見られる支え手と運営に見える
import { EXTRA_MAX } from './intake'

// 1 回に書き足せる字数。届ける画面の「いつから」「どうしたいか」(書き足しの例に挙げる中身と同じ補足の欄)の上限 EXTRA_MAX と同じ。
// 本文の上限(DESCRIPTION_MAX = 2000)にしないのは、書き足しは補足なので、本文より長くなると支え手が読む量が倍になるため
export const ADDENDUM_MAX_CHARS = EXTRA_MAX
// 書き足せる回数。札が求める 3 つ(困っていること・いつからか・どうしたいか)を 1 つずつ書き足しても足りる数。
// 全部書き足しても、AI に渡す相談文は 本文 2000 + いつから 500 + どうしたいか 500 + 書き足し 500 × 3 = 4500 字までに収まる。
// 書き足すたびに分類と提案で AI を 2 回呼ぶので、回数で上限を置く。DB(case_addenda.seq の CHECK)も同じ数で止める
export const ADDENDUM_MAX_COUNT = 3

// 解決のときか解決のあとに、相談者が書く「講じた対策とその後の経過」(利用規約 第4条3項)。同じ表に種類を分けて入れる(migrations/v2_49)。
// 1 つの相談に 1 件で、追記の回数に数えない。字数と文の確かめ方は追記と同じ(sanitizeAddendum)
export const OUTCOME_SEQ = ADDENDUM_MAX_COUNT + 1

export type AddendumBlocker =
  // 相談を決められる人でない(会社・地域の相談の担当者でないメンバー・代理の相談で登録した人でない人)
  | 'NOT_DECIDER'
  // 受付中でない(支援中・解決・終了・取り消し)
  | 'NOT_OPEN'
  // 提案をまだ作っている(届けた直後・書き足した直後)
  | 'PENDING'
  // 提案が 1 件以上ある
  | 'HAS_SUGGESTIONS'
  // 回数の上限に達した
  | 'LIMIT'

// 書き足せるか。書き足せるなら null、書き足せない理由を返す。画面に「書き足す」を出すかと、書き足しの API の両方で使う
export function addendumBlocker(input: {
  canDecide: boolean
  status: string
  suggestionsGenerated: boolean
  suggestionCount: number
  addendumCount: number
}): AddendumBlocker | null {
  if (!input.canDecide) return 'NOT_DECIDER'
  if (input.status !== 'OPEN') return 'NOT_OPEN'
  if (!input.suggestionsGenerated) return 'PENDING'
  if (input.suggestionCount > 0) return 'HAS_SUGGESTIONS'
  if (input.addendumCount >= ADDENDUM_MAX_COUNT) return 'LIMIT'
  return null
}

// 書き足しの文を確かめる。前後の空白を除いて 1 字以上・ADDENDUM_MAX_CHARS 字まで。だめなら null。
// 字数は JavaScript の length(UTF-16 の単位)で数える。DB の char_length(文字の数)はこれ以下になるので、ここを通れば DB の CHECK も通る
export function sanitizeAddendum(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text.length === 0 || text.length > ADDENDUM_MAX_CHARS) return null
  return text
}

// 提案を作っている途中として画面に待ってもらうか。作り終えていない(suggestions_generated_at が空)うち、
// 届けてから・最後に書き足してから windowMs の間は、応答のあとの処理(after)が作っているので、その場で二重に AI を呼ばない。
// 間を過ぎても作り終えていなければ(after が落ちた)、画面を開いたときにその場で作る
export function suggestionsPending(input: { generatedAt: string | null; createdAt: string; lastAddendumAt: string | null; now: number; windowMs: number }): boolean {
  if (input.generatedAt) return false
  const started = Math.max(Date.parse(input.createdAt), input.lastAddendumAt ? Date.parse(input.lastAddendumAt) : Number.NEGATIVE_INFINITY)
  return input.now - started < input.windowMs
}

// 「12/9 に書き足し」の日付(日本時間の月と日。並びは画面の言語の書き方)
export function addendumDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', timeZone: 'Asia/Tokyo' }).format(new Date(iso))
}
