// お知らせのリンクの札に出す画像(#224)。見た人の端末に外のサイトの画像を直接読ませると、その人の IP アドレスなどが
// 外のサイトに届くので、このサーバーが読んで渡す。任意の URL を受け取る中継にはしない:
//   公開ページは /api/public/news/<記事>/link-image?card=<札の印> で、公開中の記事に置いたリンクの画像だけを引く
import { createHash } from 'node:crypto'
import { newsCardUrls } from '@/lib/news/bodyBlocks'
import { fetchPublic, type FetchDeps } from '@/lib/news/publicFetch'

const MAX_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 6000
// 渡してよい画像の種類。svg は中にスクリプトを書けるので入れない
const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
  'image/avif': 'image/avif',
}

export type LinkImage = { type: string; bytes: Uint8Array<ArrayBuffer> }

// 札の印。リンク先のアドレスから作るので、記事を直して札の順番が変わっても別の画像を指さない
function linkCardKey(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 16)
}

export function linkImagePath(postId: string, url: string): string {
  return `/api/public/news/${postId}/link-image?card=${linkCardKey(url)}`
}

// 印に当たるリンクが、その記事の札にあるときだけ返す
export function cardUrlForKey(post: { body: string; external_url: string | null }, key: string | null): string | null {
  return newsCardUrls(post).find((url) => linkCardKey(url) === key) ?? null
}

export function imageTypeOf(contentType: string | null): string | null {
  return IMAGE_TYPES[(contentType ?? '').split(';')[0].trim().toLowerCase()] ?? null
}

// 上限を超えたら、そこで読むのをやめる(content-length は無いことも、違うこともある)
async function readUpTo(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!response.body || Number(response.headers.get('content-length') ?? 0) > maxBytes) {
    await response.body?.cancel()
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  if (size === 0) return null
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

// 画像を読む。https だけ・画像だけ・大きさと時間の上限つき。条件に合わなければ null(札は画像なしになる)
export async function fetchLinkImage(rawUrl: string, deps?: FetchDeps, maxBytes = MAX_BYTES): Promise<LinkImage | null> {
  try {
    // 転送と本文の読み込みを合わせた全体の上限
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    const { response } = await fetchPublic(new URL(rawUrl), { httpsOnly: true, signal: () => signal, headers: { Accept: Object.values(IMAGE_TYPES).join(',') } }, deps)
    const type = response.ok ? imageTypeOf(response.headers.get('content-type')) : null
    if (!type) {
      await response.body?.cancel()
      return null
    }
    const bytes = await readUpTo(response, maxBytes)
    return bytes && { type, bytes }
  } catch {
    return null
  }
}
