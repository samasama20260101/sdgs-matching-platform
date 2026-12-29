// web app manifest の中身。スマホへの通知を使える環境(webPushKeys)でだけ、display を standalone にする。iOS 18 までの iPhone は、standalone のアプリにだけ通知を許す。
// 鍵のない環境では今までの中身(display: browser)のまま返す。ただし iOS 26 からは、browser でも、ホーム画面に追加したサイトが既定でアプリとして開く
// (「Web アプリとして開く」が初めからオン)。アプリの中でのログインは、鍵と関係なく通る必要がある(src/lib/client/homeScreen.ts)
const BROWSER = `{
  "name": "明日もsamasama | SDGs Match",
  "short_name": "samasama",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ],
  "theme_color": "#0A1628",
  "background_color": "#ffffff",
  "display": "browser"
}
`

export function webManifest(standalone: boolean): string {
  return standalone ? `${JSON.stringify({ ...JSON.parse(BROWSER), id: '/', start_url: '/', display: 'standalone' }, null, 2)}\n` : BROWSER
}
