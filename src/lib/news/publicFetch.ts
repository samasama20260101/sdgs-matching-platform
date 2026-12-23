// 外部のサイトからサーバーが読むときの共通の取りに行き方(ページの読み取り・リンクの札・札の画像)。
// サーバーから外部へ接続するので、内部ネットワークへ向けた悪用(SSRF)を防ぐ:
//   名前解決したすべてのアドレスを確かめる / 転送(リダイレクト)は自分で追い、転送先も毎回確かめる
import { lookup } from 'node:dns/promises'
import { isBlockedAddress } from '@/lib/news/pageTextExtract'

const MAX_REDIRECTS = 3
const USER_AGENT = 'Mozilla/5.0 (compatible; samasama-news/1.0; +https://app.samasama.site)'

// 単体テストで差し替える
export type FetchDeps = { resolve: (hostname: string) => Promise<{ address: string }[]>; fetch: typeof fetch }
const DEFAULT_DEPS: FetchDeps = { resolve: (hostname) => lookup(hostname, { all: true }), fetch: (input, init) => fetch(input, init) }

async function assertPublicHost(url: URL, httpsOnly: boolean, resolve: FetchDeps['resolve']) {
  if (httpsOnly && url.protocol !== 'https:') throw new Error('https の URL だけ読み取れます')
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http(s) の URL だけ読み取れます')
  if (url.username || url.password) throw new Error('この URL は読み取れません')
  let addresses: { address: string }[]
  try {
    addresses = await resolve(url.hostname)
  } catch {
    throw new Error('サイトが見つかりませんでした(URL を確かめてください)')
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) throw new Error('この URL は読み取れません')
}

export type PublicFetchOptions = {
  headers: Record<string, string>
  // 1 回の接続ごとに呼ぶ(接続ごとに計るか、全体で 1 つにするかは呼ぶ側が決める)
  signal: () => AbortSignal
  httpsOnly?: boolean
  revalidateSeconds?: number
}

// 転送を追った先の応答。断るときは理由を持った Error を投げる
export async function fetchPublic(start: URL, options: PublicFetchOptions, deps: FetchDeps = DEFAULT_DEPS): Promise<{ response: Response; url: URL }> {
  let url = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url, options.httpsOnly ?? false, deps.resolve)
    const response = await deps.fetch(url, {
      redirect: 'manual',
      signal: options.signal(),
      headers: { 'User-Agent': USER_AGENT, ...options.headers },
      ...(options.revalidateSeconds ? { next: { revalidate: options.revalidateSeconds } } : {}),
    })
    const location = response.headers.get('location')
    if (response.status < 300 || response.status >= 400 || !location) return { response, url }
    await response.body?.cancel()
    url = new URL(location, url)
  }
  throw new Error('転送が多すぎて読み取れませんでした')
}
