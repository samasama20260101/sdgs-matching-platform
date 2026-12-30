// 参加団体・インタビューの AI 下書き用に、URL のページから本文テキストを読み取る(サーバー専用・管理者だけが使う)。
// 内部ネットワークへ向けた接続の拒否と転送の扱いは publicFetch.ts。ここでは時間・大きさ・種類(HTML だけ)を制限する
import 'server-only'

import { extractPageText } from '@/lib/news/pageTextExtract'
import { fetchPublic } from '@/lib/news/publicFetch'

const TIMEOUT_MS = 10_000
const MAX_BYTES = 2 * 1024 * 1024
export const PAGE_TEXT_MAX = 6000 // 1 ページあたり AI に渡す文字数の上限

export type PageTextResult =
  | { ok: true; url: string; title: string; text: string }
  | { ok: false; url: string; reason: string }

export type SafeHtmlResult =
  | { ok: true; html: string; finalUrl: string }
  | { ok: false; reason: string }

// 外部ページの HTML を安全に取る(ページの読み取りとリンクカードで共用)
export async function safeFetchHtml(
  rawUrl: string,
  { timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, revalidateSeconds }: { timeoutMs?: number; maxBytes?: number; revalidateSeconds?: number } = {},
): Promise<SafeHtmlResult> {
  let url: URL
  try {
    url = new URL(rawUrl.trim())
  } catch {
    return { ok: false, reason: 'URL の形が正しくありません' }
  }
  try {
    const { response, url: finalUrl } = await fetchPublic(url, {
      signal: () => AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'ja,en;q=0.5' },
      revalidateSeconds,
    })
    if (!response.ok) return { ok: false, reason: `ページを開けませんでした(${response.status})` }
    const type = response.headers.get('content-type') ?? ''
    if (!/text\/html|application\/xhtml/i.test(type)) return { ok: false, reason: 'HTML のページではありません' }
    const length = Number(response.headers.get('content-length') ?? 0)
    if (length > maxBytes * 4) return { ok: false, reason: 'ページが大きすぎます' }
    const buffer = await response.arrayBuffer()
    return { ok: true, html: new TextDecoder('utf-8').decode(buffer.slice(0, maxBytes)), finalUrl: finalUrl.toString() }
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? '時間内に読み取れませんでした' : err instanceof Error ? err.message : '読み取れませんでした'
    return { ok: false, reason }
  }
}

export async function fetchPageText(rawUrl: string): Promise<PageTextResult> {
  const result = await safeFetchHtml(rawUrl)
  if (!result.ok) return { ok: false, url: rawUrl, reason: result.reason }
  const { title, text } = extractPageText(result.html, PAGE_TEXT_MAX)
  if (text.length < 50) return { ok: false, url: rawUrl, reason: '本文を読み取れませんでした(画面を後から組み立てるページの可能性があります)' }
  return { ok: true, url: result.finalUrl, title, text }
}
