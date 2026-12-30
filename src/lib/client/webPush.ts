'use client'

// この端末のスマホへの通知(Web Push)。端末の側の登録(service worker と購読)と、サーバーの登録(/api/me/push)をそろえて扱う。
//   - 許可を求めるのは、本人が「マイページ」でオンにしたときだけ
//   - 端末の購読は、ログインしている人のものだけにする。ログアウトしたとき・ほかの人がログインしたときは、端末の側で解除する(前の人あての通知が残らない)
//   - 一度もオンにしていない端末では、購読がないことを端末の中で見るだけで、通信しない
import { apiFetch } from '@/lib/client/api'
import { isHomeScreenApp } from '@/lib/client/homeScreen'
import { forgetNotice } from '@/lib/client/tappedNotice'
import { pushSupportOf, type PushSupport } from '@/lib/domain/pushSupport'

const PATH = '/api/me/push'
const SIGN_OUT_WAIT_MS = 3000

type Registered = { publicKey: string | null; endpointHashes: string[] }

export function pushSupport(): PushSupport {
  const hasApis = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  return pushSupportOf({
    hasApis,
    permission: hasApis ? Notification.permission : null,
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    touchPoints: navigator.maxTouchPoints,
    standalone: isHomeScreenApp(),
  })
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  const registration = await navigator.serviceWorker.getRegistration('/')
  return (await registration?.pushManager?.getSubscription()) ?? null
}

async function hashOf(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// 登録と解除は 1 つずつ進める(オンにした直後の購読を、起動のときの確かめが「この人のものでない」と解除しないように)
let last: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = last.then(work, work)
  last = next.catch(() => undefined)
  return next
}

// 端末に購読があるのに、この人の登録に入っていなければ、端末の側で解除する(前の人のログアウトが済んでいなかった・鍵が替わった)
async function matchRegistered(): Promise<{ publicKey: string | null; on: boolean }> {
  const [{ publicKey, endpointHashes }, subscription] = await Promise.all([apiFetch<Registered>(PATH), currentSubscription()])
  if (!publicKey || !subscription) return { publicKey, on: false }
  const on = endpointHashes.includes(await hashOf(subscription.endpoint))
  if (!on) await Promise.all([subscription.unsubscribe(), forgetNotice()])
  return { publicKey, on }
}

// 「マイページ」の行に出す状態
export const loadPush = () => oneAtATime(matchRegistered)

// ログインした状態で開いたとき。購読のない端末では通信しない
export function dropOthersPush(): Promise<void> {
  return oneAtATime(async () => {
    if (await currentSubscription()) await matchRegistered()
  }).catch((e: unknown) => console.warn('[push] check:', e))
}

// ログインしていない状態で開いたとき・ログインが切れたとき。サーバーの行は、宛先が使えなくなったあと、次に送ったときに消える
export function dropPush(): Promise<void> {
  return oneAtATime(async () => {
    const subscription = await currentSubscription()
    if (subscription) await Promise.all([subscription.unsubscribe(), forgetNotice()])
  }).catch((e: unknown) => console.warn('[push] unsubscribe:', e))
}

// オンにする。返すのは、オンになったか(許可の画面を閉じた・断ったときは false)
export async function turnOnPush(publicKey: string): Promise<boolean> {
  // iPhone は、押した操作の中でだけ許可を求められるので、ほかのことを待つ前に聞く
  if ((await Notification.requestPermission()) !== 'granted') return false
  return oneAtATime(async () => {
    await navigator.serviceWorker.register('/sw.js')
    const registration = await navigator.serviceWorker.ready
    // 前の購読は使い回さない(前の人の宛先・前の鍵で作った購読が残っていることがある)
    await (await registration.pushManager.getSubscription())?.unsubscribe()
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
    const { endpoint, keys } = subscription.toJSON()
    try {
      await apiFetch(PATH, { method: 'POST', json: { endpoint, p256dh: keys?.p256dh, auth: keys?.auth } })
    } catch (e) {
      await subscription.unsubscribe()
      throw e
    }
    return true
  })
}

// この端末だけオフにする
export function turnOffPush(): Promise<void> {
  return oneAtATime(async () => {
    const subscription = await currentSubscription()
    if (!subscription) return
    await apiFetch(PATH, { method: 'DELETE', json: { endpoint: subscription.endpoint } })
    await subscription.unsubscribe()
  })
}

// ログアウトの前に呼ぶ(ログインが切れると、サーバーの登録を消せない)。ログアウトは全部の端末に及ぶので、登録も全部消す。
// 通信ができなくてもログアウトは止めない。端末の購読を解除しておけば、この端末には届かない
export async function endPush(available: boolean): Promise<void> {
  const everywhere = available ? apiFetch(PATH, { method: 'DELETE', json: { all: true }, keepalive: true }).catch((e: unknown) => console.warn('[push] sign-out:', e)) : null
  await Promise.race([Promise.all([everywhere, dropPush()]), new Promise((resolve) => setTimeout(resolve, SIGN_OUT_WAIT_MS))])
}
