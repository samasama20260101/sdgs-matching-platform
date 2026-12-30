// iPhone のホーム画面のアプリで通知を押したとき、画面の側で行き先へ移る。public/sw.js が書いた控えを、src/lib/client/tappedNotice.ts が読む所まで通す。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fakeIndexedDb } from './fakeIndexedDb'

const ORIGIN = 'https://app.example'
type Notice = { data: { path: string; at: number }; close: () => void }

// 端末 1 台。通知を受ける sw.js と、開いている画面。同じなのは、控えの置き場所と、端末に出ている通知の一覧だけ
function phone(standalone = true) {
  const storage = fakeIndexedDb()
  let notices: Notice[] = []
  const handlers: Record<string, (e: object) => void> = {}
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    URL, indexedDB: storage.indexedDB, console,
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, f: (e: object) => void) => { handlers[type] = f },
      // iPhone では、同じ tag でも置き換わらずに残る
      registration: { showNotification: async (_: string, o: { data: Notice['data'] }) => { const n: Notice = { data: o.data, close: () => { notices = notices.filter((x) => x !== n) } }; notices.push(n) } },
      // iPhone の sw.js からは、裏にある画面が見えないことがある
      clients: { claim: async () => undefined, matchAll: async () => [], openWindow: async () => null },
    },
  })
  const fire = async (type: string, event: object) => { let work: Promise<unknown> | undefined; handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => { work = p } }); await work }
  const moved: string[] = []
  const listeners = new Set<() => void>()
  const page = { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) }
  const show = (state: string) => { page.visibilityState = state; for (const f of listeners) f() }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { standalone, serviceWorker: { getRegistration: async () => ({ getNotifications: async () => notices }) } } })
  Object.assign(globalThis, { document: page, indexedDB: storage.indexedDB, window: { location: { href: `${ORIGIN}/me`, assign: (url: string) => { moved.push(url) } } } })
  return {
    moved, storage,
    push: (path: string) => fire('push', { data: { json: () => ({ title: 'T', body: 'B', path }) } }),
    // 押すと、通知は一覧から消える。told: 押したことが sw.js に届くか
    tap: async (told: boolean) => { const n = notices.pop()!; if (told) await fire('notificationclick', { notification: n }) },
    show,
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const later = async () => { await wait(650) }
const start = async () => (await import('../../src/lib/client/tappedNotice')).followTappedNotice()

test('裏にあるあいだに届いた通知を押すと、押したことが sw.js に届かなくても行き先へ移る。1 回だけ', async () => {
  const p = phone()
  const stop = await start()
  await later()
  p.show('hidden')
  await wait(5)
  await p.push('/old') // 押さずに残っている、前の通知
  await wait(5)
  await p.push('/talk')
  await p.tap(false)
  p.show('visible')
  await later()
  assert.deepEqual(p.moved, [`${ORIGIN}/talk`])
  p.show('hidden')
  p.show('visible')
  await later()
  assert.equal(p.moved.length, 1)
  assert.equal(p.storage.unclosed(), 0)
  stop()
})

test('通知を押さずにアイコンから開いたら、前の画面のまま', async () => {
  const p = phone()
  const stop = await start()
  p.show('hidden')
  await wait(5)
  await p.push('/talk')
  p.show('visible')
  await later()
  assert.deepEqual(p.moved, [])
  stop()
})

test('アプリを終了したまま押したら、立ち上がった画面から行き先へ移る', async () => {
  const p = phone()
  await p.push('/talk')
  await p.tap(true)
  const stop = await start()
  await later()
  assert.deepEqual(p.moved, [`${ORIGIN}/talk`])
  stop()
})

test('ログアウトなどで控えを消したら移らない。iPhone のホーム画面のアプリでなければ見ない', async () => {
  const p = phone()
  await p.push('/talk')
  await p.tap(true)
  await (await import('../../src/lib/client/tappedNotice')).forgetNotice()
  const stop = await start()
  await later()
  assert.deepEqual(p.moved, [])
  stop()
  const mac = phone(false)
  await mac.push('/talk')
  await mac.tap(true)
  await start()
  await later()
  assert.deepEqual(mac.moved, [])
})
