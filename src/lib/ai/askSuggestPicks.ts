// 提案を AI に選ばせ、答えが崩れているか空のときに、待ち時間の残りで 1 回だけ聞き直す(#193)。
// 空の答えも聞き直すのは、合う窓口があるのに AI がたまたま 1 つも選ばないことがあるため(12-23 の試験で、同じ相談の 49 回に 1 回。
// ほかの 48 回は 2〜3 件)。2 回とも空なら合うものが無いとみなして 0 件にし、決まりの並びで埋めない
import type { GenerateJsonResult } from './client'
import { parseSuggestPicks, type SuggestPick } from './prompts/suggestOrganizations'

// 聞き直すのに要る残り時間。12-11 の試験で 1 回は 1〜10 秒
export const SUGGEST_RETRY_MIN_MS = 6_000

// 返り値の null は、AI が使えない・2 回とも崩れた答え(呼ぶ側は決まりの並びを使う)。[] は、合うものが無いという答え
export async function askSuggestPicks(
  ask: (timeoutMs: number) => Promise<GenerateJsonResult>,
  candidateIds: readonly string[],
  timeoutMs: number,
  now: () => number = Date.now,
): Promise<SuggestPick[] | null> {
  const deadline = now() + timeoutMs
  let empty: SuggestPick[] | null = null
  for (let attempt = 1; ; attempt++) {
    const result = await ask(deadline - now())
    const picks = result.ok ? parseSuggestPicks(result.json, candidateIds) : null
    if (picks && picks.length > 0) return picks
    if (picks) empty = picks
    const code = picks ? 'EMPTY_PICKS' : result.ok ? 'BROKEN_PICKS' : result.code
    const canRetry = result.ok || result.code === 'INVALID_JSON'
    if (!canRetry || attempt === 2 || deadline - now() < SUGGEST_RETRY_MIN_MS) {
      if (empty) console.warn(`[suggestions] AI chose nothing (${code}, attempt ${attempt})`)
      else console.error(`[suggestions] AI unavailable (${code}); using rule order`)
      return empty
    }
    console.warn(`[suggestions] AI returned no usable picks (${code}); asking once more`)
  }
}
