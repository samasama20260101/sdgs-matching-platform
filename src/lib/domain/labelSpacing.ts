// 短い文字の字間(#219、2026-12-23 代表「文字数が少ないなら、文字間隔はできるだけ空ける」。字がつながって見えるのを防ぐ)。
// ボタン・タブ・札・まとまりの名前のような短い文字だけを広げ、文章は広げない(文章の字間は、広げると読みにくくなる)。
// 広げるのは日本語の画面だけ(globals.css の tracking-few・tracking-some)。英語とスペイン語は語の切れ目が分かりにくくなる
export const FEW_CHARS = 8
export const SOME_CHARS = 12

export type LabelSpacing = 'tracking-few' | 'tracking-some' | ''

export function labelSpacing(text: string): LabelSpacing {
  const n = [...text.trim()].length
  if (n === 0) return ''
  return n <= FEW_CHARS ? 'tracking-few' : n <= SOME_CHARS ? 'tracking-some' : ''
}
