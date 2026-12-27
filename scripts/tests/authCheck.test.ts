// サーバーでのログインの確かめ(src/lib/api/auth.ts)。実行: npm run test:units
// Supabase には聞かない(Auth の答えは、supabase-js が作る本物のエラーをここで渡す)
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from '@supabase/supabase-js'
import { tokenCheckOf } from '../../src/lib/domain/authCheck'

mock.method(console, 'error', () => undefined)

let answer: { data: { user: unknown }; error: unknown }
const STUBS: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { auth: { getUser: async () => answer } } },
}
type Loader = { _load: (request: string, parent: unknown, isMain: boolean) => unknown }
const loader = Module as unknown as Loader
const load = loader._load
loader._load = function (request, parent, isMain) {
  const stub = Object.keys(STUBS).find((k) => request === k || (k.startsWith('@/') && request.replace(/\.ts$/, '').endsWith(`/src/${k.slice(2)}`)))
  return stub ? STUBS[stub] : load.call(this, request, parent, isMain)
}

const refused = [new AuthApiError('invalid JWT', 403, 'bad_jwt'), new AuthApiError('expired', 401, undefined), new AuthApiError('no user', 404, 'user_not_found'), new AuthSessionMissingError()]
const trouble = [new AuthRetryableFetchError('fetch failed', 0), new AuthRetryableFetchError('bad gateway', 502), new AuthApiError('too many', 429, 'over_request_rate_limit'), new AuthUnknownError('html', null)]

test('Auth がはっきり断ったときだけ、ログインが切れたとする', () => {
  for (const e of refused) assert.equal(tokenCheckOf(e), 'refused', e.message)
  assert.equal(tokenCheckOf(null), 'refused')
  for (const e of trouble) assert.equal(tokenCheckOf(e), 'unavailable', e.message)
})

test('API は、Auth の一時的な失敗に 401 を返さない', async () => {
  const { requireAuthUser } = await import('../../src/lib/api/auth')
  const ask = async (error: unknown) => {
    answer = { data: { user: null }, error }
    const result = await requireAuthUser(new Request('https://app.invalid/api/me', { headers: { Authorization: 'Bearer a.b.c' } }))
    assert.ok('response' in result)
    return result.response.status
  }
  for (const e of refused) assert.equal(await ask(e), 401, e.message)
  for (const e of trouble) assert.equal(await ask(e), 503, e.message)
})
