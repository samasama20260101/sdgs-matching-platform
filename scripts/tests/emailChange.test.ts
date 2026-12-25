// メールアドレスの変更を、今のアドレスでも確かめる(#241)。実行: npm run test:units
//   1. ほかの方法でログインし直した人だけを通す判定・見られない方への案内・画面の順番(純粋関数)
//   2. 本物の /api/me/email を、DB と Auth だけ偽物にして呼ぶ。通してはいけない人の分は、コードを作らず、アドレスを変えない
//   3. Auth の設定と文面
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { advanceEmailChange, checkRelogin, codeToRecheck, lostEmailGuide, METHOD_SETTLED_DAYS, RELOGIN_FRESH_MINUTES, reloginMethods, startEmailChange, type ReloginInput } from '../../src/lib/domain/accountEmail'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

const NOW = Date.now()
const DAY = 24 * 60 * 60_000
const iso = (ms: number) => new Date(ms).toISOString()

const sec = (ms: number) => Math.floor(ms / 1000)
const LOGIN = NOW - 60_000
const old = iso(NOW - 30 * DAY)
const recent = iso(NOW - (METHOD_SETTLED_DAYS - 1) * DAY)
const none: ReloginInput = { amr: [{ method: 'otp', timestamp: sec(LOGIN) }], phoneConfirmedAt: null, phoneNumberSince: null, supporterPhoneVerifiedAt: null, identities: [{ provider: 'email', created_at: old, updated_at: iso(LOGIN) }], now: NOW }
const sms: ReloginInput = { ...none, phoneConfirmedAt: iso(LOGIN - 400), phoneNumberSince: old, supporterPhoneVerifiedAt: old }
const line = { provider: 'custom:line', created_at: old, updated_at: iso(LOGIN - 400) }
const viaLine: ReloginInput = { ...none, amr: [{ method: 'totp', timestamp: sec(NOW) }, { method: 'oauth', timestamp: sec(LOGIN) }], identities: [...none.identities!, line] }

test('今のアドレスで確かめずに変えてよいのは、前から使っている方法でログインし直したばかりの人だけ', () => {
  const blocker = (i: ReloginInput) => checkRelogin(i).blocker
  assert.equal(checkRelogin(sms).method, 'PHONE')
  assert.equal(checkRelogin(viaLine).method, 'LINE')
  assert.equal(checkRelogin({ ...viaLine, identities: [{ ...line, provider: 'google' }] }).method, 'GOOGLE')

  // メールのコードで入ったまま。LINE や電話番号を前から足してあっても通さない
  assert.equal(blocker(none), 'NOT_RELOGIN')
  assert.equal(blocker({ ...sms, phoneConfirmedAt: iso(NOW - 3 * DAY) }), 'NOT_RELOGIN')
  assert.equal(blocker({ ...viaLine, amr: none.amr }), 'NOT_RELOGIN')
  // SMS・LINE でログインした少しあとに、同じ端末でメールのコード・別の方法でログインし直した(ログインの記録とセッションが別のもの)
  for (const minutes of [10, 1]) {
    assert.equal(blocker({ ...sms, phoneConfirmedAt: iso(LOGIN - minutes * 60_000) }), 'NOT_RELOGIN')
    assert.equal(blocker({ ...viaLine, identities: [{ ...line, updated_at: iso(LOGIN - minutes * 60_000) }] }), 'NOT_RELOGIN')
  }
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
    assert.equal(blocker({ ...sms, phoneNumberSince: v }), 'METHOD_TOO_NEW')
  }
  // 確かめ直しただけなら、使い始めた日時は変わらない
  assert.equal(blocker({ ...sms, supporterPhoneVerifiedAt: recent }), null)
  // 前からの Google と、足したばかりの LINE の記録が重なり、どちらで入ったか分からない
  assert.equal(blocker({ ...viaLine, identities: [{ ...line, provider: 'google' }, { ...line, created_at: iso(LOGIN) }] }), 'METHOD_TOO_NEW')
})

test('「今のアドレスのメールが見られない方」の案内は、その人に当てはまる 1 つだけ', () => {
  assert.deepEqual(reloginMethods({ ...sms, identities: [line, { ...line, provider: 'google', created_at: recent }] }), { ready: ['PHONE', 'LINE'], waiting: ['GOOGLE'] })
  assert.deepEqual(reloginMethods({ ...sms, phoneNumberSince: null }), { ready: [], waiting: [] }, 'いつ使えるようになるか言えない方法は案内しない')
  assert.deepEqual(reloginMethods(none), { ready: [], waiting: [] })
  const guide = (o: Partial<Parameters<typeof lostEmailGuide>[0]>) => lostEmailGuide({ confirmedBy: null, ready: [], waiting: [], supporterMember: false, canAddLine: false, ...o })
  assert.equal(guide({ confirmedBy: 'LINE', ready: ['LINE'] }), 'CONFIRMED')
  assert.equal(guide({ ready: ['LINE'], supporterMember: true }), 'RELOGIN')
  assert.equal(guide({ waiting: ['LINE'], supporterMember: true }), 'MEMBER')
  assert.equal(guide({ waiting: ['LINE'] }), 'WAIT')
  assert.equal(guide({ canAddLine: true }), 'ADD_LINE')
  assert.equal(guide({}), 'CANNOT')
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

test('コードが違ったときは、2 通送ったときだけ、どちらのアドレスのコードかを見直してもらう', () => {
  const both = startEmailChange(true)
  assert.equal(codeToRecheck(both), 'CURRENT')
  assert.equal(codeToRecheck(advanceEmailChange(both, false) as typeof both), 'NEW')
  assert.equal(codeToRecheck(startEmailChange(false)), null, '1 通だけの人に、もう 1 通の話をしない')
})

test('お問い合わせを案内するのは支援団体のメンバーだけ。本人と確かめられない人には、退会して登録し直すことを案内する', () => {
  const src = readFileSync(join(process.cwd(), 'src/components/app/EmailChange.tsx'), 'utf8')
  const shown = src.slice(src.indexOf("{guide === 'CONFIRMED'"))
  assert.equal(shown.match(/\{contact\}/g)?.length, 2)
  assert.match(shown, /\{supporterMember \? \((?:(?!\) : \()[\s\S])*\{contact\}/)
  assert.match(shown, /guide === 'MEMBER' && \([^)]*lostMember[^/]*\/Lead>\s*\{contact\}/)
  for (const locale of ['ja', 'en', 'es']) {
    const t = JSON.parse(readFileSync(join(process.cwd(), `messages/${locale}/app.json`), 'utf8')).emailChange as Record<string, string>
    assert.deepEqual(Object.keys(t).filter((k) => k.startsWith('lostContact')), [], locale)
    assert.ok(t.lostCannotWithoutLine.includes('{rejoin}'), locale)
  }
})

// Auth の決まりをまねた偽物で、画面の進め方をどの設定・どの順番でも最後まで行けることを確かめる
test('設定を false に戻したあと・途中でやめたあとでも、新しいアドレスのコードから先に入れれば終わる', () => {
  for (const needsBoth of [true, false]) {
    const confirmed = new Set<string>()
    let progress: ReturnType<typeof advanceEmailChange> = startEmailChange(false)
    for (let i = 0; i < 2 && typeof progress !== 'string'; i++) {
      const step: string = progress.steps[progress.index]
      assert.ok(needsBoth || step === 'NEW', '届かないコードを聞いた')
      confirmed.add(step)
      progress = advanceEmailChange(progress, needsBoth ? confirmed.size === 2 : confirmed.has('NEW'))
    }
    assert.equal(progress, 'DONE')
  }
  // 今のアドレスのコードを聞く所には、いつもその道がある
  const src = readFileSync(join(process.cwd(), 'src/components/app/EmailChange.tsx'), 'utf8')
  // 出すのは、コードを送り直したあとだけ(ふだんは「次の画面で入れます」の案内と食い違うため)
  assert.match(src, /\{canResend && asksCurrent && resent && <Button[^\n]*startEmailChange\(false\)[^\n]*te\('newFirst'\)/)
  assert.match(src, /onClick=\{\(\) => \{ setResent\(true\); void send\(sent\.to\) \}\}/)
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
// コードを確かめたセッションの持ち主
let verifiedUser = AUTH_ID
let updateError: { code?: string; status?: number } | null = null
let calls: string[] = []
const verifier = {
  auth: {
    verifyOtp: async ({ email, token }: { email: string; token: string }) => {
      calls.push(`verify ${email}`)
      if (token !== '705126') return { data: { session: null }, error: { status: 403, code: 'otp_expired' } }
      return { data: { session: doubleConfirm ? null : { user: { id: verifiedUser } } }, error: null }
    },
    signOut: async () => { calls.push('signOut') },
  },
}
const table = (name: string) => {
  const q = {
    select: () => q, eq: () => q,
    maybeSingle: async () => ({ data: name === 'users' ? { id: 'u1', auth_user_id: AUTH_ID, role: 'PERSON', is_suspended: false, locale: 'ja', user_consents: [{ document: 'TERMS', version: CURRENT_TERMS_VERSION }, { document: 'PRIVACY', version: CURRENT_PRIVACY_VERSION }] } : profile, error: null }),
    update: (row: Row) => ({ eq: async () => { calls.push(`update ${name}`); Object.assign(profile!, row); return { error: null } } }),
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
      updateUserById: async (id: string, p: Row) => {
        if (updateError) return { error: updateError }
        calls.push(`update ${id} ${p.email}`)
        // Auth は、管理 API でアドレスを変えると、待っているコードと送った日時をすべて消す(ClearAllPendingTokens)
        Object.assign(authUser, { email: p.email, new_email: undefined, phone_change_sent_at: undefined })
        return { error: null }
      },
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

const OLD = 'hanako@example.com', NEW = 'hanako.new@example.com', PHONE = '819000000000'
async function reset(o: { by?: 'email' | 'line'; aal?: string } = {}) {
  const login = Math.floor(Date.now() / 1000) - 60
  authUser = {
    id: AUTH_ID, email: OLD, phone: PHONE, factors: [],
    phone_confirmed_at: iso(o.by ? NOW - 9 * DAY : login * 1000 + 300), phone_change_sent_at: old,
    identities: [{ provider: 'email', created_at: old, updated_at: old }],
  }
  // 相談者が、前からつないである LINE でログインし直した
  if (o.by === 'line') Object.assign(authUser, { phone: '', phone_confirmed_at: null, phone_change_sent_at: null, identities: [{ provider: 'custom:line', created_at: old, updated_at: iso(login * 1000 + 300) }] })
  const { keyedHash } = await import('../../src/lib/server/keyedHash')
  profile = o.by === 'line' ? null : { phone_verified_at: old, phone_key: await keyedHash('supporter-phone', PHONE), phone_key_at: old }
  holders = []
  waits = { data: true, error: null }
  limited = false
  doubleConfirm = true
  verifiedUser = AUTH_ID
  updateError = null
  calls = []
  return `x.${Buffer.from(JSON.stringify({ sub: AUTH_ID, aal: o.aal ?? 'aal1', amr: [{ method: o.by === 'line' ? 'oauth' : 'otp', timestamp: login }] })).toString('base64url')}.y`
}
async function call(method: 'GET' | 'POST' | 'PUT', token: string, json?: unknown) {
  const route = (await import(join(process.cwd(), 'src/app/api/me/email/route.ts'))) as Record<string, (r: Request) => Promise<Response>>
  const r = await route[method](new Request('https://example.invalid/api/me/email', { method, headers: { Authorization: `Bearer ${token}` }, body: json === undefined ? undefined : JSON.stringify(json) }))
  return { status: r.status, body: (await r.json()) as Row }
}

test('ほかの方法でログインし直した人は、新しいアドレスのコードだけで変えられる。今までのアドレスには変わったことだけを知らせる', async () => {
  for (const [setting, by, method] of [[true, undefined, 'PHONE'], [false, undefined, 'PHONE'], [true, 'line', 'LINE']] as const) {
    const token = await reset({ by })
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
  const cases: [string, string, () => string | Promise<string>][] = [
    ['メールのコードで入ったまま', 'NOT_RELOGIN', () => reset({ by: 'email' })],
    ['電話番号のない人', 'NOT_RELOGIN', async () => { const t = await reset(); authUser.phone = ''; return t }],
    ['支え手でない人の SMS', 'NOT_RELOGIN', async () => { const t = await reset(); profile = null; return t }],
    ['番号を替えたばかり', 'METHOD_TOO_NEW', async () => { const t = await reset(); profile!.phone_key_at = iso(NOW - DAY); return t }],
    ['記録と違う番号', 'METHOD_TOO_NEW', async () => { const t = await reset(); authUser.phone = '819099999999'; return t }],
    ['番号の記録がない', 'METHOD_TOO_NEW', async () => { const t = await reset(); profile = { phone_verified_at: old }; return t }],
    ['LINE をつないだばかり', 'METHOD_TOO_NEW', async () => { const t = await reset({ by: 'line' }); authUser.identities = [{ ...line, created_at: iso(NOW - DAY), updated_at: iso(Math.floor(Date.now() / 1000) * 1000 - 60_000) }]; return t }],
    ['2段階認証がまだ', 'MFA_REQUIRED', async () => { const t = await reset(); authUser.factors = [{ status: 'verified' }]; return t }],
    ['アドレスがまだない', 'NO_EMAIL', async () => { const t = await reset(); authUser.email = undefined; return t }],
  ]
  for (const [name, code, prepare] of cases) {
    const token = await prepare()
    authUser.new_email = NEW
    for (const [method, json] of [['POST', { email: NEW }], ['PUT', { email: NEW, code: '705126' }]] as const) {
      const r = await call(method, token, json)
      assert.deepEqual([r.status >= 400, r.body.code], [true, code], `${name} ${method}`)
    }
    assert.deepEqual(calls, [], name)
    if (code !== 'MFA_REQUIRED') assert.equal((await call('GET', token)).body.confirmedBy, null, name)
  }
  // 2段階認証まで済んでいれば通る
  const token = await reset({ aal: 'aal2' })
  authUser.factors = [{ status: 'verified' }]
  assert.equal((await call('POST', token, { email: NEW })).status, 200)
})

test('SMS でログインし直す道は、2 回目も使える(管理 API でアドレスを変えると、Auth の日時が消える)', async () => {
  for (const to of [NEW, 'hanako.third@example.com']) {
    const token = await (async () => {
      if (to === NEW) return reset()
      // 1 回目のあとの Auth のまま、もう一度 SMS でログインし直す
      const kept = { ...authUser }, record = { ...profile }
      const t = await reset()
      Object.assign(authUser, { email: kept.email, phone_change_sent_at: kept.phone_change_sent_at })
      profile = record
      return t
    })()
    assert.equal((await call('POST', token, { email: to })).status, 200)
    assert.equal((await call('PUT', token, { email: to, code: '705126' })).status, 200)
    assert.deepEqual([authUser.email, authUser.phone_change_sent_at], [to, undefined])
  }
})

test('番号の記録がない・違うときは、いまから使い始めたものとして記録し、7 日待ってもらう', async () => {
  for (const change of [() => { profile = { phone_verified_at: old } }, () => { authUser.phone = '819099999999' }]) {
    const token = await reset()
    change()
    const { body } = await call('GET', token)
    assert.deepEqual([body.confirmedBy, body.ready, body.waiting], [null, [], ['PHONE']])
    assert.ok(Date.now() - Date.parse(profile!.phone_key_at as string) < 60_000)
    assert.ok(!JSON.stringify(profile).includes(authUser.phone as string), '番号そのものは残さない')
    // もう一度開いても、数え直さない
    const at = profile!.phone_key_at
    await call('GET', token)
    assert.equal(profile!.phone_key_at, at)
  }
  // 支え手として確かめていない人の番号は記録しない
  const token = await reset()
  profile = { phone_verified_at: null }
  assert.deepEqual((await call('GET', token)).body.waiting, [])
  assert.deepEqual(profile, { phone_verified_at: null })
})

test('別の人のセッションが返ったら変えたことにしない。確かめたあとで変えられなければ、はじめからと伝える', async () => {
  mock.method(console, 'error', () => undefined)
  const token = await reset()
  authUser.new_email = NEW
  doubleConfirm = false
  verifiedUser = '00000000-0000-4000-8000-000000000002'
  const other = await call('PUT', token, { email: NEW, code: '705126' })
  assert.deepEqual([other.status, other.body.code], [400, 'CODE_WRONG'])
  assert.deepEqual(calls, [`verify ${NEW}`, 'signOut'])
  for (const [error, code] of [[{ status: 500 }, 'RESTART'], [{ code: 'email_exists' }, 'TAKEN']] as const) {
    doubleConfirm = true
    updateError = error
    calls = []
    assert.equal((await call('PUT', token, { email: NEW, code: '705126' })).body.code, code)
    assert.deepEqual(calls, [`verify ${NEW}`])
  }
})

test('コードが違う・ほかの人のアドレス・頼んでいないアドレス・回数の上限では変えない', async () => {
  const token = await reset()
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
  const token = await reset({ by: 'email' })
  assert.deepEqual((await call('GET', token)).body, { confirmedBy: null, ready: ['PHONE'], waiting: [], currentCodeSent: true })
  waits = { data: null, error: { code: 'PGRST202' } }
  assert.deepEqual((await call('GET', token)).body, { confirmedBy: null, ready: ['PHONE'], waiting: [], currentCodeSent: false })
})

// ---------------------------------------------------------------------------
// 3. Auth の設定と文面。両方の環境で、今のアドレスでも確かめる。メールにリンクと、相手のアドレスを載せない
// ---------------------------------------------------------------------------
test('Auth の設定は両方のコードを求め、文面は届いた先で分ける', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), 'ops/supabase-auth', p), 'utf8')
  // double_confirm_changes は、enable_confirmations も true のときだけ働く(書かないと CLI の既定の false が流れる)
  for (const env of ['staging', 'production']) {
    const email = read(`${env}/supabase/config.toml`).match(/^\[auth\.email\]\n([\s\S]*?)\n\[/m)![1]
    for (const key of ['enable_confirmations', 'double_confirm_changes']) assert.match(email, new RegExp(`^${key} = true$`, 'm'), `${env} ${key}`)
  }
  // enable_confirmations を true にすると 1 時間の送信数の上限が働くので、既定(2 通)のままにしない
  assert.ok(Number(read('staging/supabase/config.toml').match(/^email_sent = (\d+)$/m)![1]) >= 100)
  const html = read('staging/supabase/templates/email-change-code.html').replace(/<!--[\s\S]*?-->/g, '')
  assert.equal(html.match(/\{\{ if eq \.SendingTo \.NewEmail \}\}/g)?.length, html.match(/\{\{ else \}\}/g)?.length)
  assert.equal(html.match(/\{\{ if /g)?.length, html.match(/\{\{ end \}\}/g)?.length)
  assert.doesNotMatch(html, /\{\{ \.(ConfirmationURL|NewEmail|Email|SendingTo|TokenHash)|href=/)
})
