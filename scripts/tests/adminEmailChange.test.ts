// 運営がメンバーのメールアドレスを変えたとき、今までのアドレスにも知らせる。DB・Auth・メールは偽物。実行: npm run test:units
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { stubModules, callApi } from './apiOnPostgres'
import { buildEmailChangedEmail } from '../../src/lib/server/noticeEmail'

const ORG = '00000000-0000-4000-8000-000000000001', USER = '00000000-0000-4000-8000-000000000002'
const OLD = 'hanako@example.com', NEW = 'hanako.new@example.com', ORIGIN = 'https://app.invalid'
let current: string | undefined
let locale = 'ja'
let readable = true
let changeable = true
let mail: 'SENT' | 'FAILED' | 'NO_MAILER' = 'SENT'
let calls: unknown[][] = []

const rows: Record<string, () => unknown> = {
  users: () => ({ id: USER, auth_user_id: 'auth-1', role: 'PERSON', is_suspended: false, locale }),
  organizations: () => ({ id: ORG, application: { purpose: 'SUPPORT' }, status: 'ACTIVE' }),
  organization_memberships: () => ({ status: 'ACTIVE' }),
}
const table = (name: string) => {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[name](), error: null }), insert: async (row: unknown) => { calls.push(['log', JSON.stringify(row)]); return { error: null } } }
  return q
}
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: table, auth: { admin: {
    getUserById: async () => (readable ? { data: { user: { id: 'auth-1', email: current } }, error: null } : { data: { user: null }, error: { status: 500 } }),
    updateUserById: async (_id: string, p: { email: string }) => { if (!changeable) return { error: { status: 500 } }; calls.push(['change', p.email]); current = p.email; return { error: null } },
  } } } },
  '@/lib/api/auth': { requireAdmin: async () => ({ appUser: { id: 'admin' } }) },
  '@/lib/server/authUsers': { authUserIdsByEmail: async () => [] },
  '@/lib/server/notifyUser': { openMailer: async () => (mail === 'NO_MAILER' ? null : { origin: ORIGIN, send: async (to: string, m: unknown) => { calls.push(['mail', to, m]); return mail === 'SENT' } }) },
})
async function change(o: Partial<{ email: string | undefined; locale: string; readable: boolean; changeable: boolean; mail: typeof mail }> = {}) {
  current = 'email' in o ? o.email : OLD
  locale = o.locale ?? 'ja'
  readable = o.readable ?? true
  changeable = o.changeable ?? true
  mail = o.mail ?? 'SENT'
  calls = []
  return callApi('admin/accounts/email', 'POST', { json: { organizationId: ORG, userId: USER, email: NEW, confirmedWithOrganization: true } })
}

test('変え終えてから、今までのアドレスに、本人が変えたときと同じ文を本人の言語で送る', async () => {
  for (const l of ['ja', 'en', 'es']) {
    assert.deepEqual(await change({ locale: l }), { status: 200, body: { ok: true, previousNotified: true } })
    assert.deepEqual(calls.map((c) => c[0]), ['change', 'log', 'mail'])
    assert.deepEqual(calls[2], ['mail', OLD, buildEmailChangedEmail(l, ORIGIN)])
    assert.ok(!JSON.stringify(calls[2]).includes(NEW), '知らせに新しいアドレスを書かない')
    assert.ok(!String(calls[1][1]).includes('@'), '記録にアドレスを残さない')
  }
})

test('知らせを送れなくても、変更は成功のまま。運営には送れなかったと返す', async () => {
  mock.method(console, 'error', () => undefined)
  for (const failed of ['FAILED', 'NO_MAILER'] as const) {
    assert.deepEqual(await change({ mail: failed }), { status: 200, body: { ok: true, previousNotified: false } })
    assert.equal(current, NEW)
  }
})

test('前のアドレスがない人には送らない。変えられなかったとき・前のアドレスを読めないときも送らない', async () => {
  mock.method(console, 'error', () => undefined)
  for (const email of [undefined, '']) {
    assert.deepEqual(await change({ email }), { status: 200, body: { ok: true, previousNotified: null } })
    assert.deepEqual(calls.map((c) => c[0]), ['change', 'log'])
  }
  for (const o of [{ changeable: false }, { readable: false }]) {
    assert.equal((await change(o)).status, 500)
    assert.deepEqual(calls, [])
  }
})
