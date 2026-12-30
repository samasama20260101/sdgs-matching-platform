// お知らせのリンクの札の画像(#224)。見た人の端末に外のサイトの画像を直接読ませないために、このサーバーが読んで渡す。
// 引けるのは、公開中の記事に置いたリンクの画像だけ(?card= は札の印。URL は受け取らない)。
// 取れないときは 404 を返し、札は画像なしになる(src/components/news/LinkCardImage.tsx)
import { isUuid } from '@/lib/api/validation'
import { cardUrlForKey, fetchLinkImage } from '@/lib/news/linkImage'
import { fetchLinkPreview } from '@/lib/news/linkPreview'
import { getPublishedNewsById } from '@/lib/news/queries'

// 直ることがあるので、短くだけ覚えさせる
function noImage() {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } })
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const post = isUuid(id) ? await getPublishedNewsById(id) : null
  const url = post && cardUrlForKey(post, new URL(request.url).searchParams.get('card'))
  if (!url) return noImage()
  const { image } = await fetchLinkPreview(url)
  const found = image ? await fetchLinkImage(image) : null
  if (!found) return noImage()
  return new Response(found.bytes, {
    headers: {
      'Content-Type': found.type,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=604800',
      // ほかのサイトの画面に貼って使わせない
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  })
}
