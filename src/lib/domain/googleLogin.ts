// Google でログイン(#183)の決まり。画面とサーバーの両方から使う純粋関数だけを置く。
//   - Google Identity Services(GIS)の公式のボタンで ID トークンを受け取り、Supabase に渡す(signInWithIdToken)。
//     Google の画面に出る戻り先が自分のドメインになり、Supabase のドメインが出ない
//   - 別の窓(popup)でなく、同じ窓で行き来する形(ux_mode: redirect)にする。iOS では redirect が必須と Google が書いていて、
//     ポップアップを止める設定の端末でも動く。Google は ID トークンを自分のサーバーの GOOGLE_RECEIVER_PATH に POST し、
//     サーバーは中身を保存せず /auth/callback に渡す(トークンは # のうしろに置くので、サーバーの記録に残らない)
//   - NEXT_PUBLIC_GOOGLE_CLIENT_ID がない環境では、今までの signInWithOAuth のまま
// 仕様: https://developers.google.com/identity/gsi/web/reference/js-reference
//       https://developers.google.com/identity/gsi/web/guides/supported-browsers
//       https://supabase.com/docs/guides/auth/social-login/auth-google

// Google が ID トークンを送ってくる先。OAuth クライアントの「承認済みのリダイレクト URI」と 1 文字も違わないこと(変えたら Google の側も直す)
export const GOOGLE_RECEIVER_PATH = '/api/auth/google'

// off: 出さない / oauth: 今までの方式 / gis: 公式のボタン / embedded: アプリの中のブラウザなので、メールを案内する
export type GoogleLoginMode = 'off' | 'oauth' | 'gis' | 'embedded'

export function googleLoginMode(input: { enabled: boolean; clientId: string; userAgent: string; iosHomeScreenApp: boolean }): GoogleLoginMode {
  if (!input.enabled) return 'off'
  if (!input.clientId) return 'oauth'
  return isEmbeddedBrowser(input.userAgent, input.iosHomeScreenApp) ? 'embedded' : 'gis'
}

// Google のログインの入口が画面に出ているか
export function offersGoogle(mode: GoogleLoginMode): boolean {
  return mode === 'oauth' || mode === 'gis'
}

// アプリの中のブラウザ(LINE・Instagram など)か。Google はアプリの中のブラウザでのログインを断るので、どちらの方式でも入れない。
//   - Android の WebView は「; wv)」が付く
//   - iPhone・iPad の WebView は「Safari/」が付かない(Safari・Chrome・Firefox・Edge には付く)。ホーム画面から開いたアプリにも付かないが、
//     ほかのアプリの中ではないので除く(navigator.standalone で見分ける)
const EMBEDDED_APPS = /\bLine\/|\bFBA[NV]\/|\bFB_IAB\/|\bInstagram\b|\bBarcelona\b|\bTwitter\b|\bMicroMessenger\/|\bKAKAOTALK\b|\bmusical_ly|\bBytedanceWebview\/|\bTikTok\b/i

export function isEmbeddedBrowser(userAgent: string, iosHomeScreenApp: boolean): boolean {
  if (EMBEDDED_APPS.test(userAgent)) return true
  if (/Android/.test(userAgent)) return /; ?wv\)/.test(userAgent)
  return !iosHomeScreenApp && /iPhone|iPad|iPod/.test(userAgent) && !/Safari\//.test(userAgent)
}

// ボタンの幅(px)。公式のボタンは 400px まで。200px より狭いと文字が入らない
export function googleButtonWidth(available: number): number {
  return Math.min(400, Math.max(200, Math.floor(available)))
}

// ---- 使い捨ての値(nonce) ----
// 元の値を端末に置き、ハッシュを Google に渡す。ID トークンに入って返るハッシュと、元の値のハッシュが同じかを Supabase が確かめる(SHA-256 の 16 進)

export function newNonce(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)))
}

export async function hashNonce(nonce: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))))
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// ID トークンが、この端末のこのタブで始めたログインのものか。別の人のトークンを送りつけて、その人のアカウントで入らせる手口を止める
// (Supabase も確かめるが、Auth の設定で切れるので、画面でも確かめる)。署名は Supabase が確かめる
export async function matchesNonce(credential: string, nonce: string): Promise<boolean> {
  const payload = credential.split('.')[1] ?? ''
  try {
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as { nonce?: unknown } | null
    return typeof claims?.nonce === 'string' && claims.nonce === await hashNonce(nonce)
  } catch {
    return false
  }
}

// ---- Google に行っているあいだ、端末(sessionStorage)に置く値 ----
export const GOOGLE_PENDING_KEY = 'samasama.googleLogin'

// next: ログインのあとに戻る画面 / nonce: 元の値
export type GooglePending = { nonce: string; next: string }

export function parseGooglePending(raw: string | null): GooglePending | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<GooglePending> | null
    if (typeof value?.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(value.nonce) || typeof value.next !== 'string') return null
    return { nonce: value.nonce, next: value.next }
  } catch {
    return null
  }
}

// ---- Google からの POST を受ける ----
const CREDENTIAL_MAX = 8192
const CREDENTIAL_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const CREDENTIAL_KEY = 'google_credential'

function readCredential(value: unknown): string | null {
  return typeof value === 'string' && value.length <= CREDENTIAL_MAX && CREDENTIAL_SHAPE.test(value) ? value : null
}

// 受け取ったあとに送る先。受け取れなかったときも同じ画面に送り、そこで知らせる。
// csrf は GIS が Cookie と本文の両方に入れる値(g_csrf_token)。違っていれば断る。
// Cookie は 5 分で消えるので、ない人は断らない(2 段階の確認などで Google の画面に 5 分より長くいた人が入れなくなる)。
// Cookie がないときも、送りつけられたトークンは matchesNonce と Supabase が断る
export function googleReceiverRedirect(input: { credential: unknown; csrfBody: unknown; csrfCookie: string | null }): string {
  const base = '/auth/callback?via=google'
  const credential = readCredential(input.credential)
  if (!credential || (input.csrfCookie !== null && input.csrfBody !== input.csrfCookie)) return base
  return `${base}#${CREDENTIAL_KEY}=${credential}`
}

export function googleCredentialOf(hash: string): string | null {
  return readCredential(new URLSearchParams(hash.replace(/^#/, '')).get(CREDENTIAL_KEY))
}
