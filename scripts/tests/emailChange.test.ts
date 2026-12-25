// メールアドレスの変更を、今のアドレスでも確かめる(#241)。実行: npm run test:units
//   1. ほかの方法で入り直した人だけを通す判定・見られない方への案内・画面の順番(純粋関数)
//   2. 本物の /api/me/email を、DB と Auth だけ偽物にして呼ぶ。通してはいけない人の分は、コードを作らず、アドレスを変えない
//   3. Auth の設定と文面
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { advanceEmailChange, checkRelogin, lostEmailGuide, METHOD_SETTLED_DAYS, RELOGIN_FRESH_MINUTES, reloginMethods, startEmailChange, type ReloginInput } from '../../src/lib/domain/accountEmail'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

const NOW = Date.now()
const DAY = 24 * 60 * 60_000
const iso = (ms: number) => new Date(ms).toISOString()

const sec = (ms: number) => Math.floor(ms / 1000)
const LOGIN = NOW - 60_000
const old = iso(NOW - 30 * DAY)
const recent = iso(NOW - (METHOD_SETTLED_DAYS - 1) * DAY)
const none: ReloginInput = { amr: [{ method: 'otp', timestamp: sec(LOGIN) }], phoneConfirmedAt: null, phoneChangeSentAt: null, supporterPhoneVerifiedAt: null, identities: [{ provider: 'email', created_at: old, updated_at: iso(LOGIN) }], now: NOW }
const sms: ReloginInput = { ...none, phoneConfirmedAt: iso(LOGIN - 400), phoneChangeSentAt: old, supporterPhoneVerifiedAt: old }
const line = { provider: 'custom:line', created_at: old, updated_at: iso(LOGIN - 400) }
const viaLine: ReloginInput = { ...none, amr: [{ method: 'totp', timestamp: sec(NOW) }, { method: 'oauth', timestamp: sec(LOGIN) }], identities: [...none.identities!, line] }

test('今のアドレスで確かめずに変えてよいのは、前から使っている方法で入り直したばかりの人だけ', () => {
  const blocker = (i: ReloginInput) => checkRelogin(i).blocker
  assert.equal(checkRelogin(sms).method, 'PHONE')
  assert.equal(checkRelogin(viaLine).method, 'LINE')
  assert.equal(checkRelogin({ ...viaLine, identities: [{ ...line, provider: 'google' }] }).method, 'GOOGLE')

  // メールのコードで入ったまま。LINE や電話番号を前から足してあっても通さない
  assert.equal(blocker(none), 'NOT_RELOGIN')
  assert.equal(blocker({ ...sms, phoneConfirmedAt: iso(NOW - 3 * DAY) }), 'NOT_RELOGIN')
  assert.equal(blocker({ ...viaLine, amr: none.amr }), 'NOT_RELOGIN')
  assert.equal(blocker({ ...viaLine, identities: [{ ...line, updated_at: iso(NOW - 3 * DAY) }] }), 'NOT_RELOGIN')
  // 知らない連携先・読めないトークン
  assert.equal(blocker({ ...viaLine, identities: [{ ...line, provider: 'constructor' }] }), 'NOT_RELOGIN')
  for (const amr of [undefined, null, 'oauth', [], ['oauth'], [null], [{ method: 'oauth', timestamp: String(sec(LOGIN)) }]]) assert.equal(blocker({ ...viaLine, amr }), 'NOT_RELOGIN')
  // 相談者など、個人の支え手として電話番号を確かめていない人の SMS
  assert.equal(blocker({ ...sms, supporterPhoneVerifiedAt: null }), 'NOT_RELOGIN')

  // 時間がたった
  const late = NOW - (RELOGIN_FRESH_MINUTES + 1) * 60_000
  assert.equal(blocker({ ...sms, amr: [{ method: 'otp', timestamp: sec(late) }], phoneConfirmedAt: iso(late) }), 'LOGIN_TOO_OLD')
  assert.equal(blocker({ ...viaLine, amr: [{ method: 'oauth', timestamp: sec(late) }], identities: [{ ...line, updated_at: iso(late) }] }), 'LOGIN_TOO_OLD')

  // 端末を手にした人が、自分の LINE をつないで・番号を替えて入る。いつ足したか分からないときも通さない
  for (const v of [recent, iso(LOGIN), null, undefined, 'x']) {
    assert.equal(blocker({ ...viaLine, identities: [{ ...line, created_at: v }] }), 'METHOD_TOO_NEW')
    assert.equal(blocker({ ...sms, phoneChangeSentAt: v }), 'METHOD_TOO_NEW')
  }
  assert.equal(blocker({ ...sms, supporterPhoneVerifiedAt: recent }), 'METHOD_TOO_NEW')
  // 前からの Google と、足したばかりの LINE の記録が重なり、どちらで入ったか分からない
  assert.equal(blocker({ ...viaLine, identities: [{ ...line, provider: 'google' }, { ...line, created_at: iso(LOGIN) }] }), 'METHOD_TOO_NEW')
})

test('「今のアドレスのメールが見られない方」の案内は、その人に当てはまる 1 つだけ', () => {
  assert.deepEqual(reloginMethods({ ...sms, identities: [line, { ...line, provider: 'google', created_at: recent }] }), { ready: ['PHONE', 'LINE'], waiting: ['GOOGLE'] })
  assert.deepEqual(reloginMethods({ ...sms, phoneChangeSentAt: null }), { ready: [], waiting: [] }, 'いつ使えるようになるか言えない方法は案内しない')
  assert.deepEqual(reloginMethods(none), { ready: [], waiting: [] })
  const guide = (o: Partial<Parameters<typeof lostEmailGuide>[0]>) => lostEmailGuide({ confirmedBy: null, ready: [], waiting: [], supporterMember: false, canAddLine: false, ...o })
  assert.equal(guide({ confirmedBy: 'LINE', ready: ['LINE'] }), 'CONFIRMED')
  assert.equal(guide({ ready: ['LINE'], supporterMember: true }), 'RELOGIN')
  assert.equal(guide({ waiting: ['LINE'], supporterMember: true }), 'MEMBER')
  assert.equal(guide({ waiting: ['LINE'] }), 'WAIT')
  assert.equal(guide({ canAddLine: true }), 'ADD_LINE')
  assert.equal(guide({}), 'CONTACT')
})

test('画面の順番: 今のアドレス → 新しいアドレス。設定が古いままでも、送ったかどうかを読めなくても、詰まらない', () => {
  // 今のアドレスにも送った
  const both = startEmailChange(true)
  assert.deepEqual(both, { steps: ['CURRENT', 'NEW'], index: 0 })
  const second = advanceEmailChange(both, false)
  assert.deepEqual(second, { steps: ['CURRENT', 'NEW'], index: 1 })
  assert.equal(advanceEmailChange(second as typeof both, true), 'DONE')
  // 新しいアドレスだけ(初めて登録する人・double_confirm_changes = false)
  assert.equal(advanceEmailChange(startEmailChange(false), true), 'DONE')
  // 読めなくて新しいアドレスから聞いたが、Auth は今のアドレスも待っている
  const fallback = advanceEmailChange(startEmailChange(false), false)
  assert.deepEqual(fallback, { steps: ['NEW', 'CURRENT'], index: 1 })
  assert.equal(advanceEmailChange(fallback as typeof both, true), 'DONE')
  assert.equal(advanceEmailChange(fallback as typeof both, false), 'FAILED')
})

// ---------------------------------------------------------------------------
// 2. 本物の API
// ---------------------------------------------------------------------------
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://auth.invalid'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
type Row = Record<string, unknown>
const AUTH_ID = '00000000-0000-4000-8000-000000000001'
let authUser: Row = {}
let profile: Row | null = null
let holders: string[] = []
let waits: { data: unknown; error: unknown } = { data: true, error: null }
let limited = false
// Auth の設定。true なら、新しいアドレスのコードだけではセッションが返らない
let doubleConfirm = true
let calls: string[] = []
const verifier = {
  auth: {
    verifyOtp: async ({ email, token }: { email: string; token: string }) => {
      calls.push(`verify ${email}`)
      if (token !== '705126') return { data: { session: null }, error: { status: 403, code: 'otp_expired' } }
      return { data: { session: doubleConfirm ? null : { user: { id: AUTH_ID } } }, error: null }
    },
    signOut: async () => { calls.push('signOut') },
  },
}
const table = (name: string) => {
  const q = {
    select: () => q, eq: () => q,
    maybeSingle: async () => ({ data: name === 'users' ? { id: 'u1', auth_user_id: AUTH_ID, role: 'PERSON', is_suspended: false, locale: 'ja', user_consents: [{ document: 'TERMS', version: CURRENT_TERMS_VERSION }, { document: 'PRIVACY', version: CURRENT_PRIVACY_VERSION }] } : profile, error: null }),
    insert: async (row: Row) => { calls.push(`insert ${name} ${JSON.stringify(row)}`); return { error: null } },
  }
  return q
}
const supabaseAdmin = {
  from: table,
  rpc: async () => waits,
  auth: {
    getUser: async () => ({ data: { user: authUser }, error: null }),
    admin: {
      generateLink: async (p: Row) => { calls.push(`code ${p.type} ${p.newEmail}`); authUser.new_email = p.newEmail; return { data: { properties: { email_otp: '705126' } }, error: null } },
      updateUserById: async (id: string, p: Row) => { calls.push(`update ${id} ${p.email}`); return { error: null } },
    },
  },
}
const STUBS: Record<string, unknown> = {
  'server-only': {},
  '@supabase/supabase-js': { createClient: () => verifier },
  '@/lib/supabase/server': { supabaseAdmin },
  '@/lib/server/authUsers': { authUserIdsByEmail: async () => holders },
  '@/lib/server/rateLimit': { allowedByRateLimit: async () => !limited },
  '@/lib/server/notifyUser': { openMailer: async () => ({ origin: 'https://app.invalid', send: async (to: string, mail: { subject: string; text: string }) => { calls.push(`mail ${to} ${mail.text}`); return true } }) },
}
type Loader = { _load: (request: string, parent: unknown, isMain: boolean) => unknown }
const loader = Module as unknown as Loader
const load = loader._load
loader._load = function (request, parent, isMain) {
  const stub = Object.keys(STUBS).find((k) => request === k || (k.startsWith('@/') && request.replace(/\.ts$/, '').endsWith(`/src/${k.slice(2)}`)))
  return stub ? STUBS[stub] : load.call(this, request, parent, isMain)
}

const OLD = 'hanako@example.com', NEW = 'hanako.new@example.com'
function reset(o: { by?: 'email' | 'line'; aal?: string } = {}) {
  const login = Math.floor(Date.now() / 1000) - 60
  authUser = {
    id: AUTH_ID, email: OLD, phone: '819000000000', factors: [],
    phone_confirmed_at: iso(o.by ? NOW - 9 * DAY : login * 1000 + 300), phone_change_sent_at: old,
    identities: [{ provider: 'email', created_at: old, updated_at: old }],
  }
  // 相談者が、前からつないである LINE で入り直した
  if (o.by === 'line') Object.assign(authUser, { phone: '', phone_confirmed_at: null, phone_change_sent_at: null, identities: [{ provider: 'custom:line', created_at: old, updated_at: iso(login * 1000 + 300) }] })
  profile = o.by === 'line' ? null : { phone_verified_at: old }
  holders = []
  waits = { data: true, error: null }
  limited = false
  doubleConfirm = true
  calls = []
  return `x.${Buffer.from(JSON.stringify({ sub: AUTH_ID, aal: o.aal ?? 'aal1', amr: [{ method: o.by === 'line' ? 'oauth' : 'otp', timestamp: login }] })).toString('base64url')}.y`
}
async function call(method: 'GET' | 'POST' | 'PUT', token: string, json?: unknown) {
  const route = (await import(join(process.cwd(), 'src/app/api/me/email/route.ts'))) as Record<string, (r: Request) => Promise<Response>>
  const r = await route[method](new Request('https://example.invalid/api/me/email', { method, headers: { Authorization: `Bearer ${token}` }, body: json === undefined ? undefined : JSON.stringify(json) }))
  return { status: r.status, body: (await r.json()) as Row }
}

test('ほかの方法で入り直した人は、新しいアドレスのコードだけで変えられる。今までのアドレスには変わったことだけを知らせる', async () => {
  for (const [setting, by, method] of [[true, undefined, 'PHONE'], [false, undefined, 'PHONE'], [true, 'line', 'LINE']] as const) {
    const token = reset({ by })
    doubleConfirm = setting
    assert.equal((await call('GET', token)).body.confirmedBy, method)
    assert.deepEqual(await call('POST', token, { email: ` ${NEW.toUpperCase()} ` }), { status: 200, body: { ok: true } })
    assert.equal(calls[0], `code email_change_new ${NEW}`)
    assert.ok(calls[1].startsWith(`mail ${NEW} `) && calls[1].includes('705126'))
    assert.equal(calls.length, 2, '今までのアドレスにはコードを送らない')
    calls = []
    assert.deepEqual(await call('PUT', token, { email: NEW, code: '705126' }), { status: 200, body: { ok: true } })
    const notice = calls.find((c) => c.startsWith(`mail ${OLD} `))
    if (setting) {
      assert.ok(calls.includes(`update ${AUTH_ID} ${NEW}`))
      assert.ok(notice && !notice.includes(NEW), '知らせに新しいアドレスを書かない')
    } else {
      // Auth が変え終えて、知らせも送っている。できたセッションは消す
      assert.ok(calls.includes('signOut') && !notice && !calls.some((c) => c.startsWith('update ')))
    }
    const log = calls.find((c) => c.startsWith('insert audit_logs'))
    assert.ok(log?.includes('person.email_change_by_relogin') && log.includes(method) && !log.includes('@'))
  }
})

test('通してはいけない人の分は、コードを作らず、アドレスを変えない', async () => {
  mock.method(console, 'error', () => undefined)
  const cases: [string, string, () => string][] = [
    ['メールのコードで入ったまま', 'NOT_RELOGIN', () => reset({ by: 'email' })],
    ['電話番号のない人', 'NOT_RELOGIN', () => { const t = reset(); authUser.phone = ''; return t }],
    ['支え手でない人の SMS', 'NOT_RELOGIN', () => { const t = reset(); profile = null; return t }],
    ['番号を替えたばかり', 'METHOD_TOO_NEW', () => { const t = reset(); authUser.phone_change_sent_at = iso(NOW - DAY); return t }],
    ['いつ替えたか分からない', 'METHOD_TOO_NEW', () => { const t = reset(); delete authUser.phone_change_sent_at; return t }],
    ['LINE をつないだばかり', 'METHOD_TOO_NEW', () => { const t = reset({ by: 'line' }); authUser.identities = [{ ...line, created_at: iso(NOW - DAY), updated_at: iso(Math.floor(Date.now() / 1000) * 1000 - 60_000) }]; return t }],
    ['2段階認証がまだ', 'MFA_REQUIRED', () => { const t = reset(); authUser.factors = [{ status: 'verified' }]; return t }],
    ['アドレスがまだない', 'NO_EMAIL', () => { const t = reset(); authUser.email = undefined; return t }],
  ]
  for (const [name, code, prepare] of cases) {
    const token = prepare()
    authUser.new_email = NEW
    for (const [method, json] of [['POST', { email: NEW }], ['PUT', { email: NEW, code: '705126' }]] as const) {
      const r = await call(method, token, json)
      assert.deepEqual([r.status >= 400, r.body.code], [true, code], `${name} ${method}`)
    }
    assert.deepEqual(calls, [], name)
    if (code !== 'MFA_REQUIRED') assert.equal((await call('GET', token)).body.confirmedBy, null, name)
  }
  // 2段階認証まで済んでいれば通る
  const token = reset({ aal: 'aal2' })
  authUser.factors = [{ status: 'verified' }]
  assert.equal((await call('POST', token, { email: NEW })).status, 200)
})

test('コードが違う・ほかの人のアドレス・頼んでいないアドレス・回数の上限では変えない', async () => {
  const token = reset()
  authUser.new_email = NEW
  assert.equal((await call('PUT', token, { email: NEW, code: '000000' })).body.code, 'CODE_WRONG')
  assert.equal((await call('PUT', token, { email: 'other@example.com', code: '705126' })).body.code, 'CODE_WRONG')
  assert.equal((await call('PUT', token, { email: OLD, code: '705126' })).body.code, 'CODE_WRONG')
  holders = ['someone']
  assert.equal((await call('POST', token, { email: NEW })).body.code, 'TAKEN')
  assert.equal((await call('POST', token, { email: OLD })).body.code, 'SAME')
  limited = true
  for (const [method, json] of [['POST', { email: NEW }], ['PUT', { email: NEW, code: '705126' }]] as const) assert.equal((await call(method, token, json)).status, 429)
  assert.deepEqual(calls, [`verify ${NEW}`])
})

test('今のアドレスに送ったかを読めないときは false(画面は新しいアドレスから聞く)', async () => {
  const token = reset({ by: 'email' })
  assert.deepEqual((await call('GET', token)).body, { confirmedBy: null, ready: ['PHONE'], waiting: [], currentCodeSent: true })
  waits = { data: null, error: { code: 'PGRST202' } }
  assert.deepEqual((await call('GET', token)).body, { confirmedBy: null, ready: ['PHONE'], waiting: [], currentCodeSent: false })
})

// ---------------------------------------------------------------------------
// 3. Auth の設定と文面。両方の環境で、今のアドレスでも確かめる。メールにリンクと、相手のアドレスを載せない
// ---------------------------------------------------------------------------
test('Auth の設定は両方のコードを求め、文面は届いた先で分ける', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), 'ops/supabase-auth', p), 'utf8')
  for (const env of ['staging', 'production']) assert.match(read(`${env}/supabase/config.toml`), /^double_confirm_changes = true$/m, env)
  const html = read('staging/supabase/templates/email-change-code.html').replace(/<!--[\s\S]*?-->/g, '')
  assert.equal(html.match(/\{\{ if eq \.SendingTo \.NewEmail \}\}/g)?.length, html.match(/\{\{ else \}\}/g)?.length)
  assert.equal(html.match(/\{\{ if /g)?.length, html.match(/\{\{ end \}\}/g)?.length)
  assert.doesNotMatch(html, /\{\{ \.(ConfirmationURL|NewEmail|Email|SendingTo|TokenHash)|href=/)
})
