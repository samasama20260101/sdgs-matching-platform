// ログイン状態と「マイページ」の読み込みの順番。実行: npm run test:units
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createMeLoader, meFailureOf, type SessionState } from '../../src/lib/client/meLoader'
import type { MeResponse } from '../../src/lib/client/meTypes'

mock.method(console, 'error', () => undefined)

type Session = { user: { id: string } }
const A: Session = { user: { id: 'a' } }
const B: Session = { user: { id: 'b' } }
const READY = { onboarded: true, person: { id: 'p' } } as unknown as MeResponse
const NEW: MeResponse = { onboarded: false, email: 'a@example.com' }
const fail = (status: number, code?: string) => Object.assign(new Error('api'), { status, code })
const settle = () => new Promise((resolve) => setImmediate(resolve))

function setup(first: Session | null = A) {
  const env = {
    session: first,
    unreadable: false,
    answer: (async () => READY) as () => Promise<MeResponse>,
    fetches: 0,
    ended: 0,
    states: [] as SessionState['status'][],
  }
  const loader = createMeLoader<Session>({
    readSession: async () => ({ session: env.unreadable ? null : env.session, unreadable: env.unreadable }),
    fetchMe: () => { env.fetches++; return env.answer() },
    // Supabase は、消すと SIGNED_OUT を知らせる
    endSession: async () => { env.ended++; env.session = null; loader.onAuthEvent('SIGNED_OUT', null) },
    onState: (s) => env.states.push(s.status),
  })
  return { env, loader, last: () => env.states.at(-1) }
}
const failing = (status: number, code?: string) => async () => { throw fail(status, code) }

test('失敗の読み分け: ログインが切れたと言えるのは 401 だけ', () => {
  assert.equal(meFailureOf(fail(401)), 'signedOut')
  assert.equal(meFailureOf(fail(403, 'SUSPENDED')), 'suspended')
  for (const e of [fail(500), fail(503, 'MAINTENANCE_MODE'), fail(429), fail(403), new TypeError('Failed to fetch'), new SyntaxError('html'), null]) assert.equal(meFailureOf(e), 'unavailable')
})

test('読めなかったら、未ログインにせず、読み直せる', async () => {
  for (const answer of [failing(500), async () => { throw new TypeError('Failed to fetch') }]) {
    const { env, loader, last } = setup()
    env.answer = answer
    await loader.refresh()
    assert.equal(last(), 'unavailable')
    assert.equal(env.ended, 0)
    env.answer = async () => READY
    await loader.refresh()
    assert.equal(last(), 'ready')
  }
})

test('読めなかったあとに同じ人がログインし直すと、もう一度読む', async () => {
  const { env, loader, last } = setup()
  env.answer = failing(500)
  await loader.refresh()
  env.answer = async () => READY
  loader.onAuthEvent('SIGNED_IN', A)
  await settle()
  assert.equal(last(), 'ready')
})

test('同じ人の SIGNED_IN(タブに戻ったとき)では読み直さず、人が替わったら読む', async () => {
  const { env, loader } = setup()
  await loader.refresh()
  loader.onAuthEvent('SIGNED_IN', A)
  loader.onAuthEvent('TOKEN_REFRESHED', A)
  loader.onAuthEvent('INITIAL_SESSION', A)
  await settle()
  assert.equal(env.fetches, 1)
  loader.onAuthEvent('SIGNED_IN', B)
  await settle()
  assert.equal(env.fetches, 2)
})

test('もう読めている人の読み直しが失敗しても、画面はそのまま。次の機会に読み直す', async () => {
  const { env, loader } = setup()
  await loader.refresh()
  env.answer = failing(500)
  await loader.refresh()
  env.unreadable = true
  await loader.refresh()
  assert.deepEqual(env.states, ['ready'])
  env.unreadable = false
  env.answer = async () => READY
  loader.onAuthEvent('SIGNED_IN', A)
  await settle()
  assert.deepEqual(env.states, ['ready', 'ready'])
  // 別の人になってからの失敗では、前の人の画面を残さない
  env.answer = failing(500)
  loader.onAuthEvent('SIGNED_IN', B)
  await settle()
  assert.equal(env.states.at(-1), 'unavailable')
})

test('はじめの質問のあとの読み直しが失敗したら、質問に戻さず読み直してもらう', async () => {
  const { env, loader, last } = setup()
  env.answer = async () => NEW
  await loader.refresh()
  assert.equal(last(), 'needsOnboarding')
  env.answer = failing(500)
  await loader.refresh()
  assert.equal(last(), 'unavailable')
})

test('セッションを更新できないときは、未ログインにも、端末からのログアウトにもしない', async () => {
  const { env, loader, last } = setup()
  env.unreadable = true
  await loader.refresh()
  assert.equal(last(), 'unavailable')
  // 読んだあとに期限が切れ、トークンなしで聞いて 401 になったとき
  const other = setup()
  other.env.answer = async () => { other.env.unreadable = true; throw fail(401) }
  await other.loader.refresh()
  assert.equal(other.last(), 'unavailable')
  assert.equal(other.env.ended + env.ended, 0)
  // 更新できたと知らせが来たら読む
  env.unreadable = false
  loader.onAuthEvent('TOKEN_REFRESHED', A)
  await settle()
  assert.equal(last(), 'ready')
})

test('サーバーがログインを認めなかったら、端末のセッションを消して未ログインにする', async () => {
  const { env, loader, last } = setup()
  env.answer = failing(401)
  await loader.refresh()
  assert.equal(env.ended, 1)
  assert.equal(last(), 'anonymous')
  // 入り直したら、読み終わるまでログインの画面を出さない
  env.answer = async () => READY
  loader.onAuthEvent('SIGNED_IN', A)
  await settle()
  assert.deepEqual(env.states.slice(-3), ['anonymous', 'loading', 'ready'])
})

test('遅れて届いた前の答えは使わない', async () => {
  const { env, loader } = setup()
  let reject: (e: unknown) => void = () => undefined
  env.answer = () => new Promise((_, r) => { reject = r })
  const slow = loader.refresh()
  await settle()
  loader.onAuthEvent('SIGNED_OUT', null)
  reject(fail(500))
  await slow
  assert.deepEqual(env.states, ['anonymous'])
})
