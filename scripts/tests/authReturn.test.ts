// ログインの往復と URL のセッション(#181・#183)。実行: npm run test:units
// Supabase には聞かない(通信は下の fetch が受け、ブラウザの部品はここで作って渡す)。supabase-js は本物を動かす
import { test, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { dropUrlTokensScript } from '../../src/lib/domain/authReturn'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
const STORAGE_KEY = 'sb-example-auth-token'
const ORIGIN = 'https://app.example'

const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const nowSeconds = Math.floor(Date.now() / 1000)
const jwt = (sub: string) => `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, exp: nowSeconds + 3600 })}.c2ln`
const sessionOf = (sub: string) => ({
  access_token: jwt(sub), refresh_token: `refresh-${sub}`, expires_in: 3600, expires_at: nowSeconds + 3600, token_type: 'bearer',
  user: { id: sub, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
})

// ---- ブラウザのまね ----
const stored = new Map<string, string>()
const localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
}
const calls: { url: string; body: Record<string, unknown> }[] = []
let respond: (url: string) => Response = () => new Response('{}', { status: 500 })
let current = new URL(ORIGIN)
let movedTo: string | null = null
const location = {
  get href() { return current.href },
  get hash() { return current.hash },
  set hash(v: string) { current.hash = v },
  assign: (url: string) => { movedTo = url },
}
const history = { state: { page: 1 }, replaceState: (_state: unknown, _title: string, url: string) => { current = new URL(url, current) } }
Object.assign(globalThis, {
  window: { location, history, localStorage, addEventListener: () => undefined, removeEventListener: () => undefined },
  document: { visibilityState: 'visible' },
  localStorage,
  // 端末の保存だけで受け渡せることを見る(タブどうしの知らせに頼らない)
  BroadcastChannel: undefined,
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} })
    return respond(url)
  },
})
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// モジュールは「開いたとき」に 1 回動くので、画面を開き直すたびに読み込み直す
let opened = 0
async function open<T>(path: string, file: string): Promise<T> {
  current = new URL(path, ORIGIN)
  for (const key of Object.keys(require.cache)) if (key.includes('/src/lib/')) delete require.cache[key]
  return await import(`../../src/lib/${file}?open=${++opened}`) as T
}
type Client = typeof import('../../src/lib/supabase/client')
type OAuth = typeof import('../../src/lib/client/oauthLogin')
type Line = typeof import('../../src/lib/client/lineLogin')

// supabase-js の注意書き(同じ保存の場所を 2 つのクライアントが使う)と、受け取れなかった知らせは出さない
mock.method(console, 'warn', () => undefined)

beforeEach(() => {
  stored.clear()
  calls.length = 0
  movedTo = null
  current = new URL(ORIGIN)
  respond = () => json({}, 500)
})

const tokens = `access_token=${jwt('other')}&refresh_token=refresh-other&expires_in=3600&token_type=bearer`

test('URL に付いたセッションは、どの画面でも受け取らない', async () => {
  respond = () => json(sessionOf('other').user)
  for (const path of ['/consult/new', '/auth/callback?next=%2Fhome', '/me?line=linked', '/start']) {
    const { supabase } = await open<Client>(`${path}#${tokens}`, 'supabase/client')
    assert.equal((await supabase.auth.getSession()).data.session, null, path)
    assert.equal(stored.get(STORAGE_KEY), undefined, path)
  }
  assert.deepEqual(calls, [])
})

test('ログイン中の人が開いても、いまのセッションのまま', async () => {
  stored.set(STORAGE_KEY, JSON.stringify(sessionOf('me')))
  respond = () => json(sessionOf('other').user)
  const { supabase } = await open<Client>(`/me?line=linked#${tokens}`, 'supabase/client')
  assert.equal((await supabase.auth.getSession()).data.session?.user.id, 'me')
})

test('このブラウザで始めたログインは、戻った code でセッションになる', async () => {
  const start = await open<OAuth>('/start', 'client/oauthLogin')
  const redirectTo = `${ORIGIN}/auth/callback?next=%2Fconsult%2Fnew&via=line`
  assert.equal(await start.startOAuthLogin({ provider: 'custom:line', redirectTo }), true)
  const authorize = new URL(movedTo!)
  assert.equal(authorize.pathname, '/auth/v1/authorize')
  assert.equal(authorize.searchParams.get('provider'), 'custom:line')
  assert.equal(authorize.searchParams.get('redirect_to'), redirectTo)
  assert.equal(authorize.searchParams.get('code_challenge_method'), 's256')

  respond = () => json({ ...sessionOf('me'), provider_token: 'line-token' })
  const back = await open<OAuth>('/auth/callback?next=%2Fconsult%2Fnew&via=line&code=once', 'client/oauthLogin')
  assert.deepEqual(await Promise.all([back.finishOAuthLogin(), back.finishOAuthLogin()]), ['done', 'done'])
  // 2 回呼んでも code を使うのは 1 回。始めたときの控えと組になっている
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/auth\/v1\/token\?grant_type=pkce$/)
  assert.equal(calls[0].body.auth_code, 'once')
  assert.equal(createHash('sha256').update(String(calls[0].body.code_verifier)).digest('base64url'), authorize.searchParams.get('code_challenge'))
  assert.equal(current.href, redirectTo)

  // いつもの supabase が、同じ保存の場所から読める。LINE のトークンも残る(/api/me/discard-new が使う)
  const { supabase } = await open<Client>('/start', 'supabase/client')
  const { data } = await supabase.auth.getSession()
  assert.equal(data.session?.user.id, 'me')
  assert.equal(data.session?.provider_token, 'line-token')
})

test('始めていないブラウザでは、code が付いていても受け取らない', async () => {
  respond = () => json(sessionOf('other'))
  const { finishOAuthLogin } = await open<OAuth>('/auth/callback?code=once', 'client/oauthLogin')
  // 画面は、始めたときのブラウザかホーム画面のアイコンから開き直すよう案内する
  assert.equal(await finishOAuthLogin(), 'otherBrowser')
  assert.deepEqual(calls, [])
  assert.equal(stored.get(STORAGE_KEY), undefined)
  assert.equal(current.search, '')
})

test('LINE で取りやめた・code が使えなかったときは、別のブラウザとは言わない', async () => {
  const cancelled = await open<OAuth>('/auth/callback?via=line&error=access_denied', 'client/oauthLogin')
  assert.equal(await cancelled.finishOAuthLogin(), 'failed')
  const start = await open<OAuth>('/start', 'client/oauthLogin')
  await start.startOAuthLogin({ provider: 'custom:line', redirectTo: `${ORIGIN}/auth/callback` })
  respond = () => json({ code: 'flow_state_expired', msg: 'x' }, 403)
  const expired = await open<OAuth>('/auth/callback?via=line&code=once', 'client/oauthLogin')
  assert.equal(await expired.finishOAuthLogin(), 'failed')
})

test('iPhone・iPad のホーム画面から開いたアプリでだけ、LINE のアプリに切り替えない指定を付ける。ほかの URL は 1 文字も変えない', async () => {
  // Android・PC のアプリも standalone で開く。iPhone・iPad だけに navigator.standalone がある
  Object.assign(window, { matchMedia: () => ({ matches: true }) })
  const REAUTH = 'https://access.line.me/oauth2/v2.1/authorize?response_type=code&client_id=1&redirect_uri=https%3A%2F%2Fapp.example%2Fauth%2Fline&state=s&scope=openid'
  const params = async (standalone: boolean | undefined) => {
    Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true })
    const [{ lineLoginParams, startLineReauth }, { startOAuthLogin }] = [await open<Line>('/start', 'client/lineLogin'), await open<OAuth>('/start', 'client/oauthLogin')]
    await startOAuthLogin({ provider: 'custom:line', redirectTo: `${ORIGIN}/auth/callback`, queryParams: lineLoginParams() })
    const login = new URL(movedTo!).searchParams.get('disable_auto_login')
    // 退会・「LINE との連携を解除する」の前の入り直し
    respond = () => json({ url: REAUTH })
    await startLineReauth({ action: 'unlink' })
    return [login, movedTo]
  }
  assert.deepEqual([await params(undefined), await params(false)], [[null, REAUTH], [null, REAUTH]])
  assert.deepEqual(await params(true), ['true', `${REAUTH}&disable_auto_login=true`])
  delete (navigator as { standalone?: boolean }).standalone
})

test('LINE の画面へ移る 3 つの入口は、どれも同じ指定を通る', () => {
  assert.match(readFileSync('src/app/[locale]/start/page.tsx', 'utf8'), /provider: LINE_PROVIDER, redirectTo: callbackUrl\('line'\), queryParams: lineLoginParams\(\)/)
  assert.match(readFileSync('src/app/[locale]/me/page.tsx', 'utf8'), /linkIdentity\(\{\s+provider: LINE_PROVIDER,\s+options: \{[^\n]+queryParams: lineLoginParams\(\)/)
})

test('LINE から戻ってログインしていないときは、使わなかった code と state を URL から消し、あとでログインしたら「マイページ」へ送る', () => {
  const page = readFileSync('src/app/[locale]/auth/line/page.tsx', 'utf8')
  assert.match(page, /if \(state\.status === 'anonymous'\) \{\s+signedOutRef\.current = true\s+window\.history\.replaceState\(window\.history\.state, '', window\.location\.pathname\)/)
  // 「1 回だけ」の判定より先に見ないと、読み込み中の印のまま止まる
  assert.ok(page.indexOf('if (signedOutRef.current &&') > 0 && page.indexOf('if (signedOutRef.current &&') < page.indexOf('if (startedRef.current) return'))
})

test('LINE に入り直す画面の code は、ログインの受け取りに使わない', async () => {
  const start = await open<OAuth>('/start', 'client/oauthLogin')
  await start.startOAuthLogin({ provider: 'custom:line', redirectTo: `${ORIGIN}/auth/callback` })
  stored.set(STORAGE_KEY, JSON.stringify(sessionOf('me')))
  const { supabase } = await open<Client>('/auth/line?code=line-code&state=s', 'supabase/client')
  assert.equal((await supabase.auth.getSession()).data.session?.user.id, 'me')
  assert.deepEqual(calls, [])
  assert.equal(current.search, '?code=line-code&state=s')
})

// ---- URL からトークンを消すスクリプト ----
function cleaned(path: string): string {
  let url = new URL(path, ORIGIN)
  const state = { kept: true }
  runInNewContext(dropUrlTokensScript(), {
    URL, URLSearchParams,
    location: { get href() { return url.href } },
    history: { state, replaceState: (s: unknown, _t: string, next: string) => { assert.equal(s, state); url = new URL(next) } },
  })
  return url.href.slice(ORIGIN.length)
}

test('受け取らないトークンは、画面の URL と履歴から消す', () => {
  assert.equal(cleaned(`/consult/new#${tokens}`), '/consult/new')
  assert.equal(cleaned(`/en/me?line=linked#${tokens}&provider_token=x`), '/en/me?line=linked')
  assert.equal(cleaned(`/auth/callback?next=%2Fhome#${tokens}`), '/auth/callback?next=%2Fhome')
  assert.equal(cleaned('/start?access_token=a&refresh_token=b&next=%2Fhome'), '/start?next=%2Fhome')
  assert.equal(cleaned('/home#google_credential=a.b.c'), '/home')
})

test('画面が使う値は残す', () => {
  for (const path of [
    '/me?line=linked#error=server_error&error_code=identity_already_exists',
    '/auth/callback?via=google#google_credential=a.b.c',
    '/es/auth/callback?via=google#google_credential=a.b.c',
    '/auth/callback?next=%2Fhome&via=line&code=once',
    '/auth/line?code=c&state=s',
    '/privacy#article-4',
    '/consult/org?subject=COMMUNITY&shop=ab%20c',
  ]) assert.equal(cleaned(path), path)
})
