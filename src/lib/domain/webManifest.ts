// web app manifest の中身。スマホへの通知を使える環境(webPushKeys)でだけ、ホーム画面から開いたときに、ブラウザの枠のないアプリとして開く(display: standalone)。
// iPhone は、そうして開いたアプリにだけ通知を許す。ホーム画面に追加した人全員のログイン(LINE・Google)の戻り方が変わるので、鍵のない環境では今までの中身のまま返す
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
