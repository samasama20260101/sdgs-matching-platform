import 'server-only'

// LINE でログイン(#181)のサーバー側。退会と「LINE を外す」のときに、本人に LINE へ入り直してもらい、権限を取り消す。
//   1. /api/me/line/reauth が LINE の認可の URL を返す(state にだれが何をするかを署名して持たせる)
//   2. LINE から /auth/line に戻り、画面が code と state を /api/me/line/complete に送る
//   3. ここでコードをアクセストークンに替え、ID トークンの sub がアカウントの LINE と同じかを確かめてから、外す・退会して取り消す
// アクセストークンは保存しない(この処理の中で使って捨てる)。
// 最初の質問の前に「メールアドレスで入り直す」でアカウントを消すときは、LINE で入った直後のセッションにある
// アクセストークン(provider_token)を画面から受け取り、本人のものかを確かめてから取り消す(/api/me/discard-new)。
// 要る環境変数: LINE_LOGIN_CHANNEL_ID(公開してよい)・LINE_LOGIN_CHANNEL_SECRET(Worker の Secret)。どちらかがなければ LINE は使えない扱い
import { LINE_REAUTH_CALLBACK_PATH, deauthorizeOutcome } from '@/lib/domain/lineLogin'

const LINE_AUTHORIZE_URL = 'https://access.line.me/oauth2/v2.1/authorize'
const LINE_TOKEN_URL = 'https://api.line.me/oauth2/v2.1/token'
const LINE_VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify'
const LINE_CHANNEL_TOKEN_URL = 'https://api.line.me/oauth2/v3/token'
const LINE_DEAUTHORIZE_URL = 'https://api.line.me/user/v1/deauthorize'
const LINE_USERINFO_URL = 'https://api.line.me/oauth2/v2.1/userinfo'
const TIMEOUT_MS = 8000

export type LineConfig = { channelId: string; channelSecret: string }

export function lineConfig(): LineConfig | null {
  const channelId = process.env.LINE_LOGIN_CHANNEL_ID?.trim()
  const channelSecret = process.env.LINE_LOGIN_CHANNEL_SECRET?.trim()
  return channelId && channelSecret ? { channelId, channelSecret } : null
}

// state の署名の鍵。チャネルシークレットそのものでなく、用途の名前を混ぜて別の鍵にする
export function reauthSigningKey(config: LineConfig): string {
  return `samasama-line-reauth:${config.channelSecret}`
}

export function reauthRedirectUri(origin: string): string {
  return `${origin}${LINE_REAUTH_CALLBACK_PATH}`
}

export function lineAuthorizeUrl(config: LineConfig, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.channelId,
    redirect_uri: redirectUri,
    state,
    scope: 'openid',
  })
  return `${LINE_AUTHORIZE_URL}?${params.toString()}`
}

async function postForm(url: string, form: Record<string, string>, headers: Record<string, string> = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

// 認可コードを本人のアクセストークンに替え、ID トークンを LINE に確かめてもらって sub を得る
export async function exchangeLineCode(config: LineConfig, code: string, redirectUri: string): Promise<{ accessToken: string; sub: string } | null> {
  const tokenRes = await postForm(LINE_TOKEN_URL, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: config.channelId,
    client_secret: config.channelSecret,
  })
  if (!tokenRes.ok) {
    console.error('[line] token exchange failed', tokenRes.status)
    return null
  }
  const token = (await tokenRes.json().catch(() => null)) as { access_token?: unknown; id_token?: unknown } | null
  if (typeof token?.access_token !== 'string' || typeof token.id_token !== 'string') return null
  // 署名・発行元・宛先(チャネル ID)・期限は LINE の検証の API が確かめる
  const verifyRes = await postForm(LINE_VERIFY_URL, { id_token: token.id_token, client_id: config.channelId })
  if (!verifyRes.ok) {
    console.error('[line] id token verify failed', verifyRes.status)
    return null
  }
  const payload = (await verifyRes.json().catch(() => null)) as { sub?: unknown; aud?: unknown } | null
  if (typeof payload?.sub !== 'string' || payload.aud !== config.channelId) return null
  return { accessToken: token.access_token, sub: payload.sub }
}

// 画面から受け取ったアクセストークンが、このチャネルのもので、だれのものか(sub)を LINE に聞く。違えば null
export async function lineSubOfAccessToken(config: LineConfig, accessToken: string): Promise<string | null> {
  try {
    const verifyRes = await fetch(`${LINE_VERIFY_URL}?${new URLSearchParams({ access_token: accessToken }).toString()}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    const verified = (await verifyRes.json().catch(() => null)) as { client_id?: unknown } | null
    if (!verifyRes.ok || verified?.client_id !== config.channelId) return null
    const infoRes = await fetch(LINE_USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    const info = (await infoRes.json().catch(() => null)) as { sub?: unknown } | null
    return infoRes.ok && typeof info?.sub === 'string' ? info.sub : null
  } catch (e) {
    console.error('[line] access token check error', e instanceof Error ? e.message : e)
    return null
  }
}

// 本人に代わって、このチャネルへの権限を取り消す。チャネルアクセストークンは毎回 15 分のもの(ステートレス)を出して使う
export async function deauthorizeLineUser(config: LineConfig, userAccessToken: string): Promise<'revoked' | 'alreadyRevoked' | 'failed'> {
  try {
    const channelRes = await postForm(LINE_CHANNEL_TOKEN_URL, {
      grant_type: 'client_credentials',
      client_id: config.channelId,
      client_secret: config.channelSecret,
    })
    const channel = (await channelRes.json().catch(() => null)) as { access_token?: unknown } | null
    if (!channelRes.ok || typeof channel?.access_token !== 'string') {
      console.error('[line] channel token failed', channelRes.status)
      return 'failed'
    }
    const res = await fetch(LINE_DEAUTHORIZE_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${channel.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ userAccessToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const outcome = deauthorizeOutcome(res.status)
    if (outcome === 'failed') console.error('[line] deauthorize failed', res.status)
    return outcome
  } catch (e) {
    console.error('[line] deauthorize error', e instanceof Error ? e.message : e)
    return 'failed'
  }
}
