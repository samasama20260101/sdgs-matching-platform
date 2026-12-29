import 'server-only'

// 利用者へのスマホの通知(Web Push)。本人が「マイページ」でオンにした端末にだけ送る。
//   - 文は、どの知らせでも同じ 1 つだけ。相談の題・名前・番号・種類を書かない(画面を閉じていても、ほかの人に見えることがある)。変わるのは、押したときに開く先だけ
//   - 鍵(webPushKeys)のない環境では、DB も読まずに終わる
//   - 送れなくても投げない(知らせのメールと、元の操作を止めない)。送り直しもしない
//   - ログに宛先の URL を書かない(URL を知っていることが、その端末に送れることの一部なので)
import { buildPushPayload } from '@block65/webcrypto-web-push'
import { supabaseAdmin } from '@/lib/supabase/server'
import { mapInBatches } from '@/lib/concurrency'
import { mayBeNotified } from '@/lib/domain/notifiable'
import { isPushEndpoint } from '@/lib/domain/pushEndpoint'
import { webPushKeys, type WebPushKeys } from '@/lib/webPushKeys'
import { localePath } from './noticeEmail'

const PUSH_CONCURRENCY = 5
const TIMEOUT_MS = 5000
// 端末の電源が切れているあいだ、ブラウザの会社が預かる秒数
const TTL_SECONDS = 24 * 60 * 60

const TEXT: Record<string, { title: string; body: string }> = {
  ja: { title: '明日もsamasama', body: '新しい通知があります' },
  en: { title: 'samasama', body: 'You have a new notice' },
  es: { title: 'samasama', body: 'Tienes un aviso nuevo' },
}

type Device = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }

export async function sendPushes(userIds: readonly string[], path: string): Promise<void> {
  const keys = webPushKeys()
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!keys || ids.length === 0) return
  try {
    const [prefs, users, devices] = await Promise.all([
      supabaseAdmin.from('notification_prefs').select('user_id').in('user_id', ids).eq('push_enabled', true),
      supabaseAdmin.from('users').select('id, locale, withdrawn_at, is_suspended').in('id', ids),
      supabaseAdmin.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', ids),
    ])
    const error = prefs.error ?? users.error ?? devices.error
    if (error) throw error
    const enabled = new Set((prefs.data ?? []).map((p) => p.user_id as string))
    const locales = new Map((users.data ?? []).filter((u) => enabled.has(u.id as string) && mayBeNotified(u)).map((u) => [u.id as string, u.locale as string]))
    const targets = ((devices.data ?? []) as Device[]).filter((d) => locales.has(d.user_id))
    const stuck = new Set<string>()
    await mapInBatches(targets, PUSH_CONCURRENCY, (d) => push(keys, d, locales.get(d.user_id)!, path, stuck))
  } catch (e) {
    console.error('[webPush] recipients', e)
  }
}

// stuck: 時間切れになった通知のサーバー。同じ回の残りは送らない(1 台ごとに待つと、続きのメールが応答のあとの 30 秒に収まらない)
async function push(keys: WebPushKeys, device: Device, userLocale: string, path: string, stuck: Set<string>): Promise<void> {
  // 登録のときにも見ているが、送る直前にもう一度見る
  if (!isPushEndpoint(device.endpoint)) {
    console.error('[webPush] endpoint not allowed')
    return
  }
  const host = new URL(device.endpoint).hostname
  if (stuck.has(host)) return
  const locale = userLocale in TEXT ? userLocale : 'ja'
  try {
    const { headers, body } = await buildPushPayload(
      // topic: まだ届いていない通知は、新しい 1 つに置き換わる
      { data: { ...TEXT[locale], path: localePath(locale, path) }, options: { ttl: TTL_SECONDS, topic: 'notice' } },
      { endpoint: device.endpoint, expirationTime: null, keys: { p256dh: device.p256dh, auth: device.auth } },
      keys,
    )
    // 転送の先は確かめていないので、追わない
    const response = await fetch(device.endpoint, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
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
