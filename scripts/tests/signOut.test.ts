// ログアウトと、端末に残るセッション。実行: npm run test:units
// Supabase には聞かない(通信は下の fetch が受ける)。supabase-js は本物を動かす
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { DRAFT_STORAGE_KEY } from '../../src/lib/domain/consultDraft'
import { PENDING_CODE_KEY } from '../../src/lib/domain/pendingCode'
import { clearTabRecords, signOutEverywhere, signOutHere } from '../../src/lib/client/signOut'

mock.method(console, 'warn', () => undefined)

const KEY = 'session'
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const exp = Math.floor(Date.now() / 1000) + 3600
const SESSION = JSON.stringify({
  access_token: `${encode({ alg: 'HS256' })}.${encode({ sub: 'me', exp })}.c2ln`, refresh_token: 'r', expires_in: 3600, expires_at: exp, token_type: 'bearer',
  user: { id: 'me', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
})

function setup(answer: () => Promise<Response>) {
  const stored = new Map([[KEY, SESSION]])
  const scopes: (string | null)[] = []
  const { auth } = createClient('https://example.supabase.co', 'anon', {
    auth: {
      storageKey: KEY, autoRefreshToken: false, persistSession: true,
      storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) },
    },
    global: { fetch: (input) => { scopes.push(new URL(String(input)).searchParams.get('scope')); return answer() } },
  })
  return { signOut: (options?: { scope: 'local' }) => auth.signOut(options), stored, scopes }
}
const offline = async () => { throw new TypeError('Failed to fetch') }
const status = (code: number) => async () => new Response(code === 204 ? null : '{}', { status: code })

test('本人が押したログアウトは、通信が失敗しても端末からセッションを消す', async () => {
  for (const answer of [offline, status(500), status(503), status(429)]) {
    const { signOut, stored } = setup(answer)
    await signOutEverywhere(signOut)
    assert.equal(stored.has(KEY), false)
  }
})

test('通信ができれば、いままでどおり全部の端末でログアウトする', async () => {
  const { signOut, stored, scopes } = setup(status(204))
  await signOutEverywhere(signOut)
  assert.deepEqual(scopes, ['global'])
  assert.equal(stored.has(KEY), false)
})

test('途中で例外になっても、端末の分を消しに行く', async () => {
  const asked: unknown[] = []
  await signOutEverywhere(async (options) => { asked.push(options?.scope); throw new Error('subscriber') })
  assert.deepEqual(asked, [undefined, 'local'])
})

test('この端末だけのログアウトは、ほかの端末に触らない', async () => {
  const { signOut, stored, scopes } = setup(status(204))
  await signOutHere(signOut)
  assert.deepEqual(scopes, ['local'])
  assert.equal(stored.has(KEY), false)
})

test('ログアウトすると書きかけの相談をタブに残さない。入り直す流れでは残す', () => {
  const tab = new Map<string, string>()
  const device = new Map<string, string>()
  const remover = (map: Map<string, string>) => ({ removeItem: (k: string) => void map.delete(k) })
  Object.assign(globalThis, { window: { sessionStorage: remover(tab), localStorage: remover(device) } })
  tab.set(DRAFT_STORAGE_KEY, '{}')
  device.set(PENDING_CODE_KEY, '{}')
  clearTabRecords(true)
  assert.equal(tab.has(DRAFT_STORAGE_KEY), true)
  // メールのコード待ち(アドレス)は、いつも残さない
  assert.equal(device.has(PENDING_CODE_KEY), false)
  clearTabRecords(false)
  assert.equal(tab.has(DRAFT_STORAGE_KEY), false)
})
