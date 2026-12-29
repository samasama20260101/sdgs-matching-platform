import 'server-only'

// 利用者へのスマホの通知(Web Push)。本人が「マイページ」でオンにした端末にだけ送る。
//   - 文は、どの知らせでも同じ 1 つだけ。相談の題・名前・番号・種類を書かない(画面を閉じていても、ほかの人に見えることがある)。変わるのは、押したときに開く先だけ
//   - 鍵(webPushKeys)のない環境では、DB も読まずに終わる
//   - 送れなくても投げない(知らせのメールと、元の操作を止めない)。送り直しもしない
//   - ログに宛先の URL を書かない(URL を知っていることが、その端末に送れることの一部なので)
import { AsyncLocalStorage } from 'node:async_hooks'
import { buildPushPayload } from '@block65/webcrypto-web-push'
import { supabaseAdmin } from '@/lib/supabase/server'
import { mapInBatches } from '@/lib/concurrency'
import { mayBeNotified } from '@/lib/domain/notifiable'
import { isPushEndpoint } from '@/lib/domain/pushEndpoint'
import { webPushKeys, type WebPushKeys } from '@/lib/webPushKeys'
import { localePath } from './noticeEmail'
import { byIds } from './readAll'

const PUSH_CONCURRENCY = 5
const TIMEOUT_MS = 5000
// 1 回の送信の全体の上限。過ぎた分は送らない(アプリの中の印は残る)
const TOTAL_MS = 10_000
// 端末の電源が切れているあいだ、ブラウザの会社が預かる秒数
const TTL_SECONDS = 24 * 60 * 60

const TEXT: Record<string, { title: string; body: string }> = {
  ja: { title: '明日もsamasama', body: '新しい通知があります' },
  en: { title: 'samasama', body: 'You have a new notice' },
  es: { title: 'samasama', body: 'Tienes un aviso nuevo' },
}

// stuck: 時間切れになった通知のサーバー。同じ回の残りは送らない
type Run = { keys: WebPushKeys; stuck: Set<string>; limit: AbortSignal }
type Device = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }

type Notice = { userIds: readonly string[]; path: string }
const waiting = new AsyncLocalStorage<Notice[]>()

// work の中で頼まれた通知を、work が終わってから(メールを全部送ってから)まとめて送る。中で重ねて呼ぶと、いちばん外側でまとめる。
// 通知のサーバーが返事をしなくても、メールを待たせないため。Workers は応答のあとの処理を 30 秒で打ち切り、同時につなげる数にも上限がある
export async function pushesLast<T>(work: () => Promise<T>): Promise<T> {
  if (waiting.getStore()) return work()
  const notices: Notice[] = []
  try {
    return await waiting.run(notices, work)
  } finally {
    await sendPushes(notices)
  }
}

// 通知を頼む。pushesLast の中で呼ぶ
export function requestPush(userIds: readonly string[], path: string): void {
  waiting.getStore()?.push({ userIds, path })
}

async function sendPushes(notices: readonly Notice[]): Promise<void> {
  const keys = webPushKeys()
  const ids = notices.flatMap((n) => n.userIds)
  if (!keys || ids.length === 0) return
  const run: Run = { keys, stuck: new Set(), limit: AbortSignal.timeout(TOTAL_MS) }
  try {
    const [prefs, users, devices] = await Promise.all([
      byIds<{ user_id: string }>(ids, (some) => supabaseAdmin.from('notification_prefs').select('user_id').in('user_id', some).eq('push_enabled', true)),
      byIds<{ id: string; locale: string; withdrawn_at: string | null; is_suspended: boolean | null }>(ids, (some) => supabaseAdmin.from('users').select('id, locale, withdrawn_at, is_suspended').in('id', some)),
      byIds<Device>(ids, (some) => supabaseAdmin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', some)),
    ])
    const enabled = new Set(prefs.map((p) => p.user_id))
    const locales = new Map(users.filter((u) => enabled.has(u.id) && mayBeNotified(u)).map((u) => [u.id, u.locale]))
    // 同じ人に同じ画面を開く通知は、1 回だけ
    const paths = new Map<string, Set<string>>()
    for (const { userIds, path } of notices) for (const id of userIds) paths.set(id, (paths.get(id) ?? new Set()).add(path))
    const jobs = devices.flatMap((device) => (locales.has(device.user_id) ? [...paths.get(device.user_id)!].map((path) => ({ device, path })) : []))
    await mapInBatches(jobs, PUSH_CONCURRENCY, ({ device, path }) => push(run, device, locales.get(device.user_id)!, path))
    if (run.limit.aborted) console.error('[webPush] 時間の上限で打ち切った')
  } catch (e) {
    console.error('[webPush] recipients', e)
  }
}

async function push({ keys, stuck, limit }: Run, device: Device, userLocale: string, path: string): Promise<void> {
  // 登録のときにも見ているが、送る直前にもう一度見る
  if (!isPushEndpoint(device.endpoint)) {
    console.error('[webPush] endpoint not allowed')
    return
  }
  const host = new URL(device.endpoint).hostname
  if (stuck.has(host) || limit.aborted) return
  const locale = userLocale in TEXT ? userLocale : 'ja'
  try {
    const { headers, body } = await buildPushPayload(
      // topic: まだ届いていない通知は、新しい 1 つに置き換わる
      { data: { ...TEXT[locale], path: localePath(locale, path) }, options: { ttl: TTL_SECONDS, topic: 'notice' } },
      { endpoint: device.endpoint, expirationTime: null, keys: { p256dh: device.p256dh, auth: device.auth } },
      keys,
    )
    // 転送の先は確かめていないので、追わない
    const response = await fetch(device.endpoint, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), limit]) })
    await response.body?.cancel()
    if (response.status === 404 || response.status === 410) {
      // 端末が受け取りをやめた宛先
      const { error } = await supabaseAdmin.from('push_subscriptions').delete().eq('id', device.id)
      if (error) console.error('[webPush] delete', error)
    } else if (!response.ok) {
      // 403 は鍵が合わないとき。宛先のほうは悪くないので消さない
      console.error('[webPush] refused', response.status, host)
    }
  } catch (e) {
    const reason = e instanceof Error ? e.name : 'unknown'
    if (reason === 'TimeoutError') stuck.add(host)
    console.error('[webPush] send failed', reason, host)
  }
}
