import 'server-only'

// 運営への知らせ(Discord)。載せるもの・載せないものは opsNotifyFormat.ts。中身は運営の画面へのリンクから読む。
// Webhook がない環境(手元・未設定の Staging)では何もしない。
// 送り直すかは src/lib/domain/webhookRetry.ts で決める(最長 20 秒)。届けられなくても投げず、記録だけを残す。
// 待つあいだ画面を止めないように、利用者への応答の前に await せず、after か insertOnce の followUp の中で呼ぶ
import { getDeployEnv } from '@/lib/deployEnv'
import { attemptTimeoutMs, webhookRetryWait, type WebhookFailure } from '@/lib/domain/webhookRetry'

import { formatOpsEvent, opsWebhookFor, type OpsEvent } from './opsNotifyFormat'

export type { OpsEvent }

export async function notifyOps(event: OpsEvent): Promise<void> {
  try {
    const url = opsWebhookFor(event.kind, {
      DISCORD_OPS_WEBHOOK_URL: process.env.DISCORD_OPS_WEBHOOK_URL,
      DISCORD_OPS_APPLICATION_WEBHOOK_URL: process.env.DISCORD_OPS_APPLICATION_WEBHOOK_URL,
    })
    if (!url) return
    const prefix = getDeployEnv() === 'production' ? '' : '[Staging] '
    const origin = process.env.APP_ORIGIN ?? 'https://app.samasama.site'
    // flags 4 = リンクの埋め込み(プレビュー)を出さない。運営の画面は入口で止まるので、プレビューは役に立たない
    const body = JSON.stringify({ content: prefix + formatOpsEvent(event, origin), allowed_mentions: { parse: [] }, flags: 4 })

    const startedAt = Date.now()
    for (let retried = 0; ; retried++) {
      const failure = await post(url, body, attemptTimeoutMs(Date.now() - startedAt))
      if (!failure) return
      const wait = webhookRetryWait(failure, retried, Date.now() - startedAt)
      if (wait === null) {
        // 残すのは種類だけ。Webhook の URL・知らせの中身・誤りの文(URL が入ることがある)は書かない
        console.error('[opsNotify] 届けられませんでした', event.kind, failure.status)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  } catch (e) {
    console.error('[opsNotify] 送れませんでした', event.kind, e instanceof Error ? e.name : 'unknown')
  }
}

// 1 回送る。届いたら null
async function post(url: string, body: string, timeoutMs: number): Promise<WebhookFailure | null> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs) })
    // 本文は読まない(閉じないと、Workers が接続を持ったままになる)
    await res.body?.cancel().catch(() => undefined)
    return res.ok ? null : { status: res.status, retryAfter: res.headers.get('retry-after') }
  } catch (e) {
    return { status: e instanceof Error && e.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' }
  }
}
