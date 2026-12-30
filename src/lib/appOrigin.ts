// アプリの住所(og:image など、画面の HTML に書く絶対 URL の頭)。Worker の vars の APP_ORIGIN で、Staging と本番を分ける。
// 決めないと、Next.js は Workers で http://localhost:3000 を使う(共有したときに画像が出ない)。
// 設定がない・読めない・https でないときは、本番の住所にする(localhost を外に出さない)。
// ビルドのときに作り置きするページには、ビルドのときの APP_ORIGIN が入る(.github/workflows/deploy-cloudflare.yml が渡す)
export const PRODUCTION_ORIGIN = 'https://app.samasama.site'

export function appOrigin(env: Record<string, string | undefined> = process.env): string {
  const value = env.APP_ORIGIN?.trim() ?? ''
  if (!URL.canParse(value)) return PRODUCTION_ORIGIN
  const url = new URL(value)
  return url.protocol === 'https:' ? url.origin : PRODUCTION_ORIGIN
}
