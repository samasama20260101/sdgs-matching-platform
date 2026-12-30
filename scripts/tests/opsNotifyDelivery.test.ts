// 運営への知らせ(Discord)の送り直しと、呼び出し元の応答を止めないこと。通信は偽物。実行: npm run test:units
import { test, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { stubModules, callApi } from './apiOnPostgres'
import { attemptTimeoutMs, webhookRetryWait, WEBHOOK_TOTAL_MS } from '../../src/lib/domain/webhookRetry'

const CASE = '00000000-0000-4000-8000-000000000001'
const ENTRY = '00000000-0000-4000-8000-000000000002'
let saved: { id: string } | null = { id: ENTRY }
const answer = (data: unknown) => {
  const q = { select: () => q, eq: () => q, neq: () => q, upsert: () => q, maybeSingle: async () => ({ data, error: null }) }
  return q
}
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: (table: string) => answer(table === 'case_referrals' ? saved : { id: ENTRY, visibility: 'PUBLIC', name: 'テストの窓口', phone: null }) } },
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ appUser: { id: 'u1' } }) },
  '@/lib/server/caseAccess': { resolveCaseAccess: async () => ({ role: 'CONSULTEE', canDecide: true, caseRow: { status: 'OPEN', display_id: 'CASE-00012' } }) },
  '@/lib/server/supportAuth': { caseBlockedResponse: () => null },
  '@/lib/server/suggestions': {},
  '@/lib/server/caseAddenda': {},
})

test('送り直すのは 429・5xx・通信の失敗だけで、2 回まで。全体で 20 秒に収める', () => {
  for (const status of [429, 500, 503, 'TIMEOUT', 'NETWORK'] as const) {
    assert.deepEqual([0, 1, 2].map((n) => webhookRetryWait({ status }, n, 0)), [500, 1_000, null], String(status))
  }
  for (const status of [400, 401, 404]) assert.equal(webhookRetryWait({ status }, 0, 0), null)
  // Retry-After(秒)に従う。429 のほかでは見ない。読めない値は、決まった間をあける
  assert.equal(webhookRetryWait({ status: 429, retryAfter: '3' }, 0, 0), 3_000)
  assert.equal(webhookRetryWait({ status: 429, retryAfter: '1.25' }, 0, 0), 1_250)
  assert.equal(webhookRetryWait({ status: 503, retryAfter: '3' }, 0, 0), 500)
  for (const retryAfter of ['0', '', 'soon', null]) assert.equal(webhookRetryWait({ status: 429, retryAfter }, 0, 0), 500)
  // 時間内に待てないなら、早く送り直さずにやめる
  assert.equal(webhookRetryWait({ status: 429, retryAfter: '19' }, 0, 0), null)
  assert.equal(webhookRetryWait({ status: 429, retryAfter: '10' }, 1, 9_000), null)
  assert.equal(attemptTimeoutMs(17_000), 3_000)
})

type Reply = Response | Error | 'HANG'
let replies: Reply[] = []
let sentAt: number[] = []
let logs: string[] = []
beforeEach(() => {
  process.env.DISCORD_OPS_WEBHOOK_URL = 'https://hook.invalid/secret-token'
  saved = { id: ENTRY }
  replies = []
  sentAt = []
  logs = []
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  mock.method(console, 'error', (...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
  // 本物の時計で動くので、偽の時計に乗せる
  mock.method(AbortSignal, 'timeout', (ms: number) => {
    const c = new AbortController()
    setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), ms)
    return c.signal
  })
  mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    sentAt.push(Date.now())
    const reply = replies.shift() ?? 'HANG'
    if (reply === 'HANG') return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
  })
})
afterEach(() => { mock.timers.reset(); mock.restoreAll() })

// 偽の時計を、終わるまで進める。かかった時間を返す
async function elapsed(work: Promise<unknown>): Promise<number> {
  let done = false
  const end = work.then(() => { done = true })
  for (let i = 0; i < 1_000; i++) {
    await new Promise((r) => setImmediate(r))
    if (done) break
    mock.timers.tick(100)
  }
  assert.ok(done, '終わらない')
  await end
  return Date.now()
}
const send = async () => elapsed((await import('../../src/lib/server/opsNotify')).notifyOps({ kind: 'REFERRAL_CONSENT', displayId: 'CASE-00012', caseId: CASE, entryName: 'テストの窓口', entryPhone: '000-0000' }))
const status = (code: number, headers?: Record<string, string>) => new Response('{}', { status: code, headers })

test('一度断られても送り直して届ける。届いたら記録を残さない', async () => {
  for (const [first, at] of [[status(500), 500], [new TypeError('fetch failed'), 500], [status(429, { 'retry-after': '3' }), 3_000]] as const) {
    replies = [first, new Response(null, { status: 204 })]
    sentAt = []
    const start = Date.now()
    await send()
    assert.deepEqual(sentAt.map((t) => t - start), [0, at])
  }
  assert.deepEqual(logs, [])
})

test('送り直しても届かなければ、投げずに、種類だけを記録に残す', async () => {
  for (const [list, times, reason] of [
    [[status(502), status(503), status(500)], 3, '500'],
    [[status(404)], 1, '404'],
    [[new TypeError('https://hook.invalid/secret-token'), new TypeError('x'), new TypeError('https://hook.invalid/secret-token')], 3, 'NETWORK'],
  ] as const) {
    replies = [...list]
    sentAt = []
    logs = []
    await send()
    assert.deepEqual([sentAt.length, logs], [times, [`[opsNotify] 届けられませんでした REFERRAL_CONSENT ${reason}`]])
  }
})

test('応答が返らないままでも、20 秒以内にあきらめる', async () => {
  assert.ok((await send()) <= WEBHOOK_TOTAL_MS)
  assert.deepEqual([sentAt.length, logs], [3, ['[opsNotify] 届けられませんでした REFERRAL_CONSENT TIMEOUT']])
})

test('「運営から伝えてもらう」の応答は、知らせを待たない。保存できなかったときは知らせない', async () => {
  const consent = () => callApi('cases/[id]/referrals', 'POST', { params: { id: CASE }, json: { entryId: ENTRY } })
  let response: Awaited<ReturnType<typeof consent>> | undefined
  // Discord が返事をしないあいだも、時計を進めずに応答が返る
  const pending = consent().then((r) => { response = r })
  for (let i = 0; i < 200 && !response; i++) await new Promise((r) => setImmediate(r))
  const answered = response
  await elapsed(pending.then(runAfter))
  assert.deepEqual(answered, { status: 200, body: { ok: true } })
  assert.equal(sentAt.length, 3)

  saved = null
  sentAt = []
  assert.equal((await consent()).status, 404)
  await runAfter()
  assert.deepEqual(sentAt, [])
})
