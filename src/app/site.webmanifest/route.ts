// ホーム画面に追加したときの名前・アイコン・開き方(web app manifest)。中身は src/lib/domain/webManifest.ts。
// 鍵(webPushKeys)は動いている Worker の Secret なので、ビルドのときに作り置きせず、開かれるたびに決める
import { webManifest } from '@/lib/domain/webManifest'
import { webPushKeys } from '@/lib/webPushKeys'

export const dynamic = 'force-dynamic'

export function GET(): Response {
  return new Response(webManifest(webPushKeys() !== null), {
    // 鍵を入れた・外したあとに、前の中身が残らないようにする(public/ に置いていたときと同じ値)
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=0, must-revalidate' },
  })
}
