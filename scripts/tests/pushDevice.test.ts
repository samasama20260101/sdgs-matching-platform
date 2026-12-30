// スマホへの通知の、端末の側。public/sw.js(受け取る・開く)と src/lib/client/webPush.ts(登録・解除・ログアウト)。実行: npm run test:units
import { test, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { stubModules } from './apiOnPostgres'
import { pushSupportOf } from '../../src/lib/domain/pushSupport'
import { tappedNoticeUrl } from '../../src/lib/domain/tappedNotice'

// ---- 端末の中で動く sw.js ----
const ORIGIN = 'https://app.example'
type Shown = { title: string; body: string; path: unknown }
// iosApp: iPhone のホーム画面のアプリ。画面が残っていると、openWindow は前に出すだけで null を返す
function worker(openWindows: string[] = [], iosApp = false, cacheBroken = false) {
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: Shown[] = [], opened: string[] = [], moved: [string, string][] = []
  let claimed = 0
  let note: string | null = null
  const caches = { open: async () => ({ put: async (_: string, r: Response) => { if (cacheBroken) throw new Error('quota'); note = await r.text() } }), delete: async () => { note = null; return true } }
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, f: (e: unknown) => void) => { handlers[type] = f },
    registration: { showNotification: async (title: string, o: { body: string; data: { path: unknown } }) => { shown.push({ title, body: o.body, path: o.data.path }) } },
    clients: {
      claim: async () => { claimed++ },
      matchAll: async () => openWindows.map((url) => ({ url, navigate: async (to: string) => { moved.push([url, to]) } })),
      openWindow: async (url: string) => { opened.push(url); return iosApp && openWindows.length ? null : { url } },
    },
  }
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, URL, caches, Response, console: { warn: () => undefined } })
  const fire = async (type: string, event: object) => { let work: Promise<unknown> | undefined; handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => { work = p } }); assert.ok(work, 'waitUntil を呼んでいない'); await work }
  return {
    handlers, shown, opened, moved,
    claimed: () => claimed,
    note: () => (note ? JSON.parse(note) as { url: string; at?: number; tapped?: number } : null),
    activate: () => fire('activate', {}),
    push: (data: unknown) => fire('push', { data }),
    click: (path: unknown) => fire('notificationclick', { notification: { close: () => undefined, data: { path } } }),
  }
}
const FALLBACK = { title: '明日もsamasama', body: '新しい通知があります', path: '/' }

test('sw.js: 届いた文を出す。中身が壊れていても空でも、必ず 1 つ出す', async () => {
  const w = worker()
  const json = (v: unknown) => ({ json: () => v })
  await w.push(json({ title: 'samasama', body: 'You have a new notice', path: '/en/home' }))
  for (const bad of [null, undefined, { json: () => { throw new SyntaxError('x') } }, json(null), json('x'), json({}), json({ title: '', body: 'x' }), json({ title: 1, body: 'x' })]) await w.push(bad)
  assert.deepEqual(w.shown, [{ title: 'samasama', body: 'You have a new notice', path: '/en/home' }, ...Array(8).fill(FALLBACK)])
})

test('sw.js: 押すとアプリの中の画面だけを開く。開いてあるほかの画面の行き先は変えない', async () => {
  const w = worker([`${ORIGIN}/consult/new`])
  for (const path of ['/en/support/cases/1?face=org:2', '/talk', '//evil.example/x', '/\\evil.example/x', '/\t/evil.example', 'https://evil.example/', 'javascript:alert(1)', undefined, 1]) await w.click(path)
  assert.deepEqual([w.opened, w.moved], [[`${ORIGIN}/en/support/cases/1?face=org:2`, `${ORIGIN}/talk`, ...Array(7).fill(`${ORIGIN}/`)], []])
})

// client.url は最初に開いたときの URL のまま。行き先と同じでも、アプリの中で別の画面へ移っていることがある
test('sw.js: 行き先と同じ URL で開いた画面があっても、行き先を開く', async () => {
  for (const ios of [false, true]) {
    const w = worker([`${ORIGIN}/talk`], ios)
    await w.click('/talk')
    assert.deepEqual([w.opened, w.moved], [[`${ORIGIN}/talk`], ios ? [[`${ORIGIN}/talk`, `${ORIGIN}/talk`]] : []])
  }
})

test('sw.js: iPhone のホーム画面のアプリが裏に残っていたら、その画面を行き先へ移す。閉じていたら開くだけ', async () => {
  const left = worker([`${ORIGIN}/me`], true)
  await left.click('/talk')
  assert.deepEqual(left.moved, [[`${ORIGIN}/me`, `${ORIGIN}/talk`]])
  const closed = worker([], true)
  await closed.click('/talk')
  assert.deepEqual([closed.opened, closed.moved], [[`${ORIGIN}/talk`], []])
  // 通知をオンにした画面を、読み直す前から受け持つ(受け持っていない画面は移せない)
  await left.activate()
  assert.equal(left.claimed(), 1)
})

test('sw.js: 出した通知の行き先を控える。押したことが届いたら消し、画面が残っていなければ「押された」と残す。控えられなくても通知は出す', async () => {
  const data = { json: () => ({ title: 'T', body: 'B', path: '/talk' }) }
  const left = worker([`${ORIGIN}/me`], true)
  await left.push(data)
  assert.equal(left.note()?.url, `${ORIGIN}/talk`)
  assert.ok(left.note()?.at)
  await left.click('/talk')
  assert.equal(left.note(), null)
  const closed = worker([], true)
  await closed.push({ json: () => ({ title: 'T', body: 'B', path: '//evil.example/x' }) })
  assert.equal(closed.note()?.url, `${ORIGIN}/`)
  await closed.click('/talk')
  assert.deepEqual([closed.note()?.url, closed.note()?.at, typeof closed.note()?.tapped], [`${ORIGIN}/talk`, undefined, 'number'])
  const broken = worker([], true, true)
  await broken.push(data)
  await broken.click('/talk')
  assert.deepEqual([broken.shown.length, broken.opened], [1, [`${ORIGIN}/talk`]])
})

test('画面の側: 裏にいるあいだに届いた通知が残っていなければ、押されたとみて移る', () => {
  const at = { url: 'u', at: 100 }
  assert.equal(tappedNoticeUrl(at, 200, 50, false), 'u')
  assert.equal(tappedNoticeUrl(at, 200, 50, true), null) // 残っている = アイコンから開いた
  assert.equal(tappedNoticeUrl(at, 200, 150, false), null) // 画面を見ているあいだに届いた
  assert.equal(tappedNoticeUrl(at, 200, null, false), null) // 立ち上がったばかりで、いつの通知か分からない
  assert.equal(tappedNoticeUrl(null, 200, 50, false), null)
  assert.equal(tappedNoticeUrl({ url: 'u', tapped: 100 }, 200, null, false), 'u')
  assert.equal(tappedNoticeUrl({ url: 'u', tapped: 100 }, 60_100, null, false), null)
})

test('sw.js: 画面の読み込みに関わらない(fetch を受けない)', () => {
  assert.deepEqual(Object.keys(worker().handlers).sort(), ['activate', 'notificationclick', 'push'])
})

// ---- 使えるか ----
test('行と説明の出し分け', () => {
  const iphone = { hasApis: false, permission: null, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', touchPoints: 5, standalone: false }
  const mac = { hasApis: true, permission: 'default', userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', touchPoints: 0, standalone: false }
  assert.equal(pushSupportOf(iphone), 'needsHomeScreen')
  assert.equal(pushSupportOf({ ...mac, hasApis: false, touchPoints: 5 }), 'needsHomeScreen') // iPad
  assert.equal(pushSupportOf({ ...iphone, standalone: true, hasApis: true, permission: 'default' }), 'ready')
  assert.equal(pushSupportOf({ ...iphone, standalone: true, hasApis: true, permission: 'denied' }), 'denied')
  assert.equal(pushSupportOf({ ...iphone, standalone: true }), 'unsupported') // 古い iOS
  assert.equal(pushSupportOf(mac), 'ready')
  assert.equal(pushSupportOf({ ...mac, permission: 'denied' }), 'denied')
  assert.equal(pushSupportOf({ ...mac, hasApis: false }), 'unsupported')
})

// ---- 登録・解除・ログアウト ----
let calls: { method: string; json: unknown }[] = []
let server: (method: string, json?: { endpoint?: string }) => unknown
stubModules({ '@/lib/client/api': { apiFetch: async (_: string, o: { method?: string; json?: { endpoint?: string } } = {}) => { const method = o.method ?? 'GET'; calls.push({ method, json: o.json }); return server(method, o.json) } } })
mock.method(console, 'warn', () => undefined)

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
let subscription: { endpoint: string } | null = null
let registered = false
let made = 0
const subscribe = (endpoint: string) => { const s = { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { if (subscription === s) subscription = null; return true } }; subscription = s; return s }
const registration = { pushManager: { getSubscription: async () => subscription, subscribe: async () => subscribe(`https://push/${++made}`) } }
let permission = 'granted'
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistration: async () => (registered ? registration : undefined), register: async () => { registered = true }, ready: Promise.resolve(registration) } } })
Object.assign(globalThis, { Notification: { requestPermission: async () => permission } })
beforeEach(() => {
  ;[calls, subscription, registered, made, permission] = [[], null, false, 0, 'granted']
  server = (method) => (method === 'GET' ? { publicKey: 'K', endpointHashes: [] } : { ok: true })
})
const client = () => import('../../src/lib/client/webPush')

test('通知をオンにしたことのない端末・鍵のない環境では、起動でもログアウトでも通信しない', async () => {
  const { dropOthersPush, dropPush, endPush } = await client()
  await dropOthersPush()
  await dropPush()
  await endPush(false)
  assert.deepEqual(calls, [])
})

test('オンにすると登録し、オフにするとこの端末だけ消す。前の購読は使い回さない', async () => {
  const { loadPush, turnOffPush, turnOnPush } = await client()
  registered = true
  subscribe('https://push/old')
  assert.equal(await turnOnPush('K'), true)
  assert.deepEqual(calls, [{ method: 'POST', json: { endpoint: 'https://push/1', p256dh: 'p', auth: 'a' } }])
  server = (method) => (method === 'GET' ? { publicKey: 'K', endpointHashes: [hash('https://push/1')] } : { ok: true })
  assert.deepEqual(await loadPush(), { publicKey: 'K', on: true })
  await turnOffPush()
  assert.deepEqual([calls.at(-1), subscription], [{ method: 'DELETE', json: { endpoint: 'https://push/1' } }, null])
})

test('許可しなければ何も登録しない。サーバーに登録できなければ、端末の購読も戻す', async () => {
  const { turnOnPush } = await client()
  permission = 'denied'
  assert.equal(await turnOnPush('K'), false)
  assert.deepEqual([registered, calls], [false, []])
  permission = 'granted'
  server = () => { throw new Error('500') }
  await assert.rejects(turnOnPush('K'))
  assert.equal(subscription, null)
})

test('ほかの人がログインした端末では、前の人の購読を端末の側で解除する。確かめられないときと、鍵のない環境では残す', async () => {
  const { dropOthersPush } = await client()
  registered = true
  subscribe('https://push/mine')
  server = () => ({ publicKey: 'K', endpointHashes: [hash('https://push/mine')] })
  await dropOthersPush()
  assert.ok(subscription)
  server = () => { throw new Error('503') }
  await dropOthersPush()
  assert.ok(subscription)
  server = () => ({ publicKey: null, endpointHashes: [] })
  await dropOthersPush()
  assert.ok(subscription)
  server = () => ({ publicKey: 'K', endpointHashes: [hash('https://push/another')] })
  await dropOthersPush()
  assert.equal(subscription, null)
})

test('オンにした直後に起動のときの確かめが走っても、解除しない', async () => {
  const { dropOthersPush, turnOnPush } = await client()
  const saved: string[] = []
  server = async (method, json) => {
    if (method === 'GET') return { publicKey: 'K', endpointHashes: saved.map(hash) }
    await new Promise((r) => setTimeout(r, 20))
    saved.push(json!.endpoint!)
  }
  await Promise.all([turnOnPush('K'), new Promise((r) => setTimeout(r, 5)).then(dropOthersPush)])
  assert.ok(subscription)
})

test('ログアウトは、自分の登録を全部消して端末の購読も解除する。通信が失敗しても、返らなくても、3 秒で先に進む', async (t) => {
  const { endPush } = await client()
  registered = true
  subscribe('https://push/1')
  await endPush(true)
  assert.deepEqual([calls, subscription], [[{ method: 'DELETE', json: { all: true } }], null])
  subscribe('https://push/2')
  server = () => { throw new TypeError('Failed to fetch') }
  await endPush(true)
  assert.equal(subscription, null)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  subscribe('https://push/3')
  server = () => new Promise(() => undefined)
  let done = false
  const ending = endPush(true).then(() => { done = true })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([done, subscription], [false, null])
  t.mock.timers.tick(3000)
  await ending
})
