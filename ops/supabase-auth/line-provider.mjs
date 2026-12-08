// Supabase Auth に「LINE でログイン」の連携先 custom:line を作る・直す(#181)。何度流しても同じ形になる。
// config.toml の config push では独自の連携先を扱えないので、Auth の管理 API(/admin/custom-providers)で入れる。
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
//   LINE_LOGIN_CHANNEL_ID=... LINE_LOGIN_CHANNEL_SECRET=... node ops/supabase-auth/line-provider.mjs
//
// 型は OAuth2(手動の設定)。OIDC(自動検出)の型では作らない: LINE のディスカバリー文書は署名方式を ES256 とだけ書くが、
// ウェブのログインの ID トークンは HS256(チャネルシークレットで署名)で、Supabase の OIDC の型は公開鍵で検証して失敗する。
// OAuth2 の型は ID トークンを読まず、userinfo の sub を LINE の内部の ID として使う。
// scope は openid だけ(名前・画像・メールアドレスは受け取らない)。userinfo はメールを返さないので email_optional にする。
// チャネルは環境ごとに分ける(Staging は「明日もsamasama 開発用」2013064961、開発中のまま)。
// 本番に流すのは、規約の改定と一緒に、内容を示して確認をもらってから。
const url = process.env.SUPABASE_URL?.replace(/\/$/, '')
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const clientId = process.env.LINE_LOGIN_CHANNEL_ID
const clientSecret = process.env.LINE_LOGIN_CHANNEL_SECRET
if (!url || !key || !clientId || !clientSecret) {
  console.error('SUPABASE_URL・SUPABASE_SERVICE_ROLE_KEY・LINE_LOGIN_CHANNEL_ID・LINE_LOGIN_CHANNEL_SECRET を渡してください')
  process.exit(1)
}

const IDENTIFIER = 'custom:line'
const settings = {
  name: 'LINE',
  client_id: clientId,
  client_secret: clientSecret,
  authorization_url: 'https://access.line.me/oauth2/v2.1/authorize',
  token_url: 'https://api.line.me/oauth2/v2.1/token',
  userinfo_url: 'https://api.line.me/oauth2/v2.1/userinfo',
  scopes: ['openid'],
  pkce_enabled: true,
  email_optional: true,
  enabled: true,
}

const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
const base = `${url}/auth/v1/admin/custom-providers`

const current = await fetch(`${base}/${IDENTIFIER}`, { headers })
let res
if (current.status === 404) {
  res = await fetch(base, { method: 'POST', headers, body: JSON.stringify({ provider_type: 'oauth2', identifier: IDENTIFIER, ...settings }) })
} else if (current.ok) {
  res = await fetch(`${base}/${IDENTIFIER}`, { method: 'PUT', headers, body: JSON.stringify(settings) })
} else {
  console.error('読み取りに失敗しました', current.status, await current.text())
  process.exit(1)
}
const body = await res.json().catch(() => ({}))
if (!res.ok) {
  console.error('失敗しました', res.status, body)
  process.exit(1)
}
// シークレットは返ってこない。確かめに要る項目だけ出す
const { identifier, provider_type, client_id, scopes, pkce_enabled, email_optional, enabled, authorization_url, token_url, userinfo_url } = body
console.log(current.status === 404 ? '作りました' : '直しました', { identifier, provider_type, client_id, scopes, pkce_enabled, email_optional, enabled, authorization_url, token_url, userinfo_url })
