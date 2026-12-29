// Google でログイン(#183)の決まり。実行: npm run test:units
// Google には聞かない(ID トークンは、公式の文書にある形をここで作って渡す)
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import {
  GOOGLE_RECEIVER_PATH, googleButtonWidth, googleCredentialOf, googleLoginMode, googleReceiverRedirect, hashNonce,
  isEmbeddedBrowser, matchesNonce, newNonce, offersGoogle, parseGooglePending,
} from '../../src/lib/domain/googleLogin'
import { POST } from '../../src/app/api/auth/google/route'
import { NextRequest } from 'next/server'

const SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'
const CHROME_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1'
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const LINE_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.0.0'
const LINE_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Line/15.0.0/IAB'
const INSTAGRAM_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 380.0.0 (iPhone15,2; iOS 18_5; ja_JP)'
const FACEBOOK_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/510.0.0;FBDV/iPhone15,2]'
const WEBVIEW_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36'
const WEBVIEW_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

async function main() {
  // --- アプリの中のブラウザ。ふつうのブラウザを取り違えると、Google の入口が消える
  for (const ua of [SAFARI_IOS, CHROME_IOS, CHROME_ANDROID, CHROME_MAC, FIREFOX, '']) assert.equal(isEmbeddedBrowser(ua, false), false, ua)
  for (const ua of [LINE_IOS, LINE_ANDROID, INSTAGRAM_IOS, FACEBOOK_IOS, WEBVIEW_ANDROID, WEBVIEW_IOS]) assert.equal(isEmbeddedBrowser(ua, false), true, ua)
  // iPhone のホーム画面から開いたアプリは、WebView と同じ名乗り方をする。ほかのアプリの中ではないので、Google を出す
  assert.equal(isEmbeddedBrowser(WEBVIEW_IOS, true), false)

  // --- 方式: スイッチが両方に掛かり、クライアント ID がない環境では(アプリの中のブラウザでも)今までの方式のまま
  const mode = (enabled: boolean, clientId: string, userAgent = CHROME_MAC, iosHomeScreenApp = false) => googleLoginMode({ enabled, clientId, userAgent, iosHomeScreenApp })
  assert.equal(mode(false, ''), 'off')
  assert.equal(mode(false, 'id'), 'off')
  assert.equal(mode(false, 'id', LINE_IOS), 'off')
  assert.equal(mode(true, ''), 'oauth')
  assert.equal(mode(true, '', LINE_IOS), 'oauth')
  assert.equal(mode(true, 'id'), 'gis')
  assert.equal(mode(true, 'id', LINE_IOS), 'embedded')
  assert.deepEqual([mode(true, 'id', WEBVIEW_IOS), mode(true, 'id', WEBVIEW_IOS, true)], ['embedded', 'gis'])
  assert.deepEqual((['off', 'oauth', 'gis', 'embedded'] as const).map(offersGoogle), [false, true, true, false])

  // --- 公式のボタンの幅は 200〜400
  assert.deepEqual([0, 288, 327.6, 640].map(googleButtonWidth), [200, 288, 327, 400])

  // --- nonce: Google にはハッシュ(Supabase が比べる SHA-256 の 16 進)を渡す
  const nonce = newNonce()
  assert.match(nonce, /^[0-9a-f]{64}$/)
  assert.notEqual(nonce, newNonce())
  const hashed = createHash('sha256').update(nonce).digest('hex')
  assert.equal(await hashNonce(nonce), hashed)

  // --- この端末で始めたログインのトークンだけを通す
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const token = (claims: unknown) => `${part({ alg: 'RS256' })}.${part(claims)}.c2ln`
  const mine = token({ nonce: hashed, name: '山田 花子' })
  assert.equal(await matchesNonce(mine, nonce), true)
  assert.equal(await matchesNonce(mine, newNonce()), false)
  assert.equal(await matchesNonce(token({ nonce }), nonce), false) // ハッシュしていない値
  assert.equal(await matchesNonce(token({}), nonce), false)
  assert.equal(await matchesNonce(token(null), nonce), false)
  for (const broken of ['', 'a', 'a.b.c', 'a.%.c']) assert.equal(await matchesNonce(broken, nonce), false, broken)

  // --- 端末に置いた値の読み方
  assert.deepEqual(parseGooglePending(JSON.stringify({ nonce, next: '/consult/new?x=1' })), { nonce, next: '/consult/new?x=1' })
  for (const raw of [null, '', 'x', 'null', '{}', JSON.stringify({ nonce: 'short', next: '/' }), JSON.stringify({ nonce })]) {
    assert.equal(parseGooglePending(raw), null, String(raw))
  }

  // --- Google からの POST。受け取れなくても同じ画面に送り、そこで知らせる
  const failed = '/auth/callback?via=google'
  const receive = (credential: unknown, csrfBody: unknown = 'k', csrfCookie: string | null = 'k') => googleReceiverRedirect({ credential, csrfBody, csrfCookie })
  assert.equal(receive(mine), `${failed}#google_credential=${mine}`)
  assert.equal(googleCredentialOf(new URL(receive(mine), 'https://app.example').hash), mine)
  // Cookie は 5 分で消える。ない人は通し、違う値は断る
  assert.equal(receive(mine, 'k', null), `${failed}#google_credential=${mine}`)
  assert.equal(receive(mine, 'other'), failed)
  assert.equal(receive(mine, null), failed)
  // トークンの形でない値を、行き先のアドレスに入れない
  for (const bad of [undefined, null, '', 'abc', 'a.b', `${mine}&access_token=x`, `${mine}\r\nSet-Cookie: a=b`, `a.${'b'.repeat(9000)}.c`]) assert.equal(receive(bad), failed, String(bad).slice(0, 40))
  for (const hash of ['', '#', '#access_token=a.b.c', '#google_credential=abc']) assert.equal(googleCredentialOf(hash), null, hash)

  // --- 受け口そのもの: 303 で GET に替え、保存させない
  const post = (body: string, cookie?: string) => POST(new NextRequest(`https://app.example${GOOGLE_RECEIVER_PATH}`, {
    method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) },
  }))
  const good = await post(new URLSearchParams({ credential: mine, g_csrf_token: 'k' }).toString(), 'g_csrf_token=k')
  assert.equal(good.status, 303)
  assert.equal(good.headers.get('location'), `${failed}#google_credential=${mine}`)
  assert.equal(good.headers.get('cache-control'), 'no-store')
  assert.equal((await post(new URLSearchParams({ credential: mine, g_csrf_token: 'k' }).toString(), 'g_csrf_token=z')).headers.get('location'), failed)
  assert.equal((await post('')).headers.get('location'), failed)

  // --- 置き場所: Google に登録するアドレスと、受け口のファイル・入口の通り道・手順書がそろっている
  assert.ok(existsSync(`src/app${GOOGLE_RECEIVER_PATH}/route.ts`))
  assert.match(readFileSync('src/proxy.ts', 'utf8'), /pathname === GOOGLE_RECEIVER_PATH/)
  assert.ok(readFileSync('docs/operations.md', 'utf8').includes(`https://app.samasama.site${GOOGLE_RECEIVER_PATH}`))
  // 公式のスクリプトを読むのは 1 か所だけ(ログインの画面で部品を出したときだけ読む)
  assert.match(readFileSync('src/lib/client/googleLogin.ts', 'utf8'), /accounts\.google\.com\/gsi\/client/)

  console.log('googleLogin.test: ok')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
