// 運営への知らせ(Discord の Webhook)を送り直すかの決まり(純粋関数)。送るのは src/lib/server/opsNotify.ts。
// 二重に届くのは許す(届かないより良い)。Workers は応答のあとの処理(after)を 30 秒で打ち切るので、送り直しも含めて 20 秒に収める
export const WEBHOOK_TOTAL_MS = 20_000
// 1 回の送信を待つ長さ。3 回とも時間切れでも全体に収まる(6 + 0.5 + 6 + 1 + 6 = 19.5 秒)
const ATTEMPT_MS = 6_000
// 送り直すまでの間。要素の数が、送り直す回数の上限
const RETRY_WAITS_MS = [500, 1_000]
// 送り直しに、少なくともこれだけは残っていること
const MIN_ATTEMPT_MS = 2_000

// status: 応答の状態コード。応答がなかったときは TIMEOUT か NETWORK
export type WebhookFailure = { status: number | 'TIMEOUT' | 'NETWORK'; retryAfter?: string | null }

export const attemptTimeoutMs = (elapsedMs: number) => Math.min(ATTEMPT_MS, WEBHOOK_TOTAL_MS - elapsedMs)

// 次に送るまで待つ長さ。もう送らないなら null。retried: これまでに送り直した回数
export function webhookRetryWait(failure: WebhookFailure, retried: number, elapsedMs: number): number | null {
  if (retried >= RETRY_WAITS_MS.length) return null
  const { status } = failure
  // ほかの 4xx(Webhook が消された・中身の誤り)は、送り直しても同じ
  if (typeof status === 'number' && status !== 429 && status < 500) return null
  // Retry-After は秒。ないとき・読めないときは決まった間をあける
  const asked = status === 429 ? Number(failure.retryAfter ?? NaN) * 1_000 : NaN
  const wait = Math.max(RETRY_WAITS_MS[retried], Number.isFinite(asked) ? Math.ceil(asked) : 0)
  // 言われた時間より早く送り直しても断られるだけなので、時間内に待てないならやめる
  return elapsedMs + wait + MIN_ATTEMPT_MS <= WEBHOOK_TOTAL_MS ? wait : null
}
