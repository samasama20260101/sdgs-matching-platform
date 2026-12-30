// LINE でログイン(#181)の決まり。画面とサーバーの両方から使う純粋関数だけを置く。
//   - Supabase Auth の独自の連携先 `custom:line`(OAuth2 の型。作り方は ops/supabase-auth/line-provider.mjs)
//   - LINE から受け取るのは LINE の内部の ID(sub)だけ。メールアドレスは使わない(取得権限の申請もしない)
//   - 退会と「LINE を外す」では、LINE の権限を取り消す(LINE ログイン開発ガイドラインの必須事項)。
//     取り消しには本人のアクセストークンが要るので、その場で LINE に入り直してもらい、トークンはサーバーの中だけで使って捨てる

export const LINE_PROVIDER = 'custom:line'

// 入り直したあとに LINE から戻る画面(言語の接頭辞を付けない固定のパス)。LINE のチャネルのコールバック URL に足す
export const LINE_REAUTH_CALLBACK_PATH = '/auth/line'

// LINE のアプリに切り替えて行う自動ログインを止め、同じ窓の中の LINE の画面でログインしてもらう指定(認可の URL に付ける)。
// LINE のアプリからは、始めた窓でなく、いつものブラウザに戻る。iPhone・iPad のホーム画面から開いたアプリで始めると、ログインの控えが別の所にあって続けられない。
// iOS だけの disable_ios_auto_login もあるが、LINE は後からできたこちらを勧めている
// https://developers.line.biz/ja/docs/line-login/integrate-line-login/
export const LINE_IN_WINDOW = { disable_auto_login: 'true' }

// 入り直しの有効時間。LINE の画面で迷っても足りる長さにし、それより古い戻りは断る
export const LINE_REAUTH_TTL_SECONDS = 10 * 60

// この端末で前に LINE で入ったかを覚えるキー(localStorage)。海外から入る人や英語の画面でも、前に使った方法は出す
export const LAST_LOGIN_KEY = 'samasama.lastLogin'

// 「LINEでログイン」を出すか。LINE は日本の人の連絡手段なので、日本からの接続・日本語の画面・前に LINE で入った端末のどれかで出す。
// ログインの前に分かるのはこの 3 つだけ(住んでいる国は、ログインのあとの最初の質問で聞く)
export function shouldOfferLineLogin(input: { country: string | null; locale: string; usedLineBefore: boolean }): boolean {
  return input.usedLineBefore || input.locale === 'ja' || input.country?.toUpperCase() === 'JP'
}

// 「LINE を外す」を出せるか。ほかのログインの方法が残るときだけ(外すと入れなくなる人を作らない)
export function canUnlinkLine(providers: readonly string[]): boolean {
  return providers.includes(LINE_PROVIDER) && providers.length >= 2
}

// ログインの方法のうち LINE だけの人(メールアドレスがない)。招待と知らせのメールが届かないので、アドレスの登録を案内する
export function isLineOnly(providers: readonly string[]): boolean {
  return providers.length > 0 && providers.every((p) => p === LINE_PROVIDER)
}

type IdentityLike = { provider: string; id?: string | null; identity_id?: string | null; identity_data?: Record<string, unknown> | null }

// アカウントにつながっている LINE(Supabase の identities のうち custom:line)。LINE の内部の ID と、外すときに使う identity の id
export function lineIdentityOf(identities: readonly IdentityLike[] | null | undefined): { sub: string; identityId: string | null } | null {
  const identity = (identities ?? []).find((i) => i.provider === LINE_PROVIDER)
  if (!identity) return null
  const fromData = identity.identity_data?.sub
  const sub = typeof fromData === 'string' && fromData ? fromData : identity.id ?? null
  return sub ? { sub, identityId: identity.identity_id ?? null } : null
}

// 退会のときに LINE をどう扱うか。
//   - LINE がつながっていない・この環境に LINE の設定がない → そのまま退会する
//   - 入り直して確かめた → 退会してから権限を取り消す
//   - 「LINE に入れない」を選んだ → 取り消さずに退会する(LINE のアプリの「連動アプリ」から本人が外せると案内する)
//   - どれでもない → 入り直してもらう
export type WithdrawLineStep = 'proceed' | 'revoke' | 'proceedWithoutRevoke' | 'reauth'

export function withdrawLineStep(input: { lineLinked: boolean; lineConfigured: boolean; reauthenticated: boolean; skipLine: boolean }): WithdrawLineStep {
  if (!input.lineLinked || !input.lineConfigured) return 'proceed'
  if (input.reauthenticated) return 'revoke'
  if (input.skipLine) return 'proceedWithoutRevoke'
  return 'reauth'
}

// LINE の権限の取り消し(POST /user/v1/deauthorize)の答えの読み方。
// 400 は「もう取り消してある」(本人が LINE のアプリで外した・前に取り消した)なので、済んだものとして扱う
export function deauthorizeOutcome(status: number): 'revoked' | 'alreadyRevoked' | 'failed' {
  if (status === 204 || status === 200) return 'revoked'
  if (status === 400) return 'alreadyRevoked'
  return 'failed'
}

// ---- 入り直しの state(LINE の画面を往復するあいだ、だれが何をするためかを持ち回る) ----
// 形は `<本文の base64url>.<HMAC-SHA256 の base64url>`。本文は JSON で、秘密の値は入れない(URL に載るため)。
// 戻ったあとの API は、ログイン中の本人(Bearer)と state の uid が同じことも確かめる

export type LineReauthState = {
  uid: string // Supabase Auth のユーザー ID
  exp: number // UNIX 秒
  // eraseContents = 退会の画面で「相談の内容も消す」を選んだか
} & ({ action: 'unlink' } | { action: 'withdraw'; eraseContents: boolean })

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    return Uint8Array.from(binary, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function hmac(key: string, body: string): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(body)))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function signLineReauthState(state: LineReauthState, key: string): Promise<string> {
  if (!key) throw new Error('signing key is empty')
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(state)))
  return `${body}.${toBase64Url(await hmac(key, body))}`
}

export async function verifyLineReauthState(token: string, key: string, nowSeconds: number): Promise<LineReauthState | null> {
  if (!key || typeof token !== 'string' || token.length > 2048) return null
  const [body, signature, extra] = token.split('.')
  if (!body || !signature || extra !== undefined) return null
  const given = fromBase64Url(signature)
  if (!given || !sameBytes(given, await hmac(key, body))) return null
  const raw = fromBase64Url(body)
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    return null
  }
  const s = parsed as { uid?: unknown; action?: unknown; eraseContents?: unknown; exp?: unknown }
  if (typeof s.uid !== 'string' || !s.uid) return null
  if (typeof s.exp !== 'number' || !Number.isFinite(s.exp) || s.exp < nowSeconds) return null
  if (s.action === 'unlink') return { uid: s.uid, action: s.action, exp: s.exp }
  // 消すと選んだかが分からない退会は通さない
  if (s.action === 'withdraw' && typeof s.eraseContents === 'boolean') return { uid: s.uid, action: s.action, eraseContents: s.eraseContents, exp: s.exp }
  return null
}

// 「マイページ」で LINE から戻ったときに出す知らせ。?line=linked・unlinked・cancelled・link と、
// つなごうとした LINE がほかのアカウントのもの(Supabase が戻り先のクエリかハッシュに error_code を付ける)
export type LineNotice = 'linked' | 'unlinked' | 'cancelled' | 'inUse' | 'failed' | 'suggest'

export function lineNoticeOf(query: URLSearchParams, hash: URLSearchParams): LineNotice | null {
  const errorCode = query.get('error_code') ?? hash.get('error_code')
  if (errorCode === 'identity_already_exists') return 'inUse'
  if (errorCode || query.get('error') || hash.get('error')) return query.get('line') === 'linked' ? 'failed' : null
  const line = query.get('line')
  if (line === 'linked' || line === 'unlinked' || line === 'cancelled') return line
  // メールで入り直した人(はじめるの「前にメールアドレスで使っていた方」)。LINE をつなぐ欄を勧める
  if (line === 'link') return 'suggest'
  return null
}
