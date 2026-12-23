// ボットよけ(Cloudflare Turnstile、#225)の印を Cloudflare に確かめる、サーバーで唯一の場所。
// 判定の決まりは src/lib/domain/turnstile.ts。ログインのコードの送信は Supabase Auth が自分で確かめるので、ここを通らない。
//   - TURNSTILE_SECRET_KEY(Worker の Secret)がなければ確かめずに通す(手元・鍵を入れる前の環境・止めたいとき)
//   - 3 秒で打ち切る。印と IP はログに残さない
// 単体テストから読むので server-only は付けない(秘密の値は実行時の環境変数だけで、画面のコードからは使わない)
import { clientIpFrom } from '@/lib/rateLimitKey'
import { judgeSiteverify, readTurnstileToken, type TurnstileAction, type TurnstileOutcome } from '@/lib/domain/turnstile'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const TIMEOUT_MS = 3000

function hostnameOf(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).hostname
  } catch {
    return null
  }
}

// 印を取った画面のホスト名として認めるもの: いま開いているアドレスと、その環境のアプリのアドレス
function expectedHostnames(headers: Headers): string[] {
  return [hostnameOf(headers.get('host')), hostnameOf(process.env.APP_ORIGIN ?? 'https://app.samasama.site')].filter((h): h is string => h !== null)
}

export async function verifyTurnstile(input: { token: unknown; action: TurnstileAction; headers: Headers }, fetcher: typeof fetch = fetch): Promise<TurnstileOutcome> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim()
  if (!secret) return 'disabled'
  // 印がなくても Cloudflare に聞く。動いていれば「印がない」と返るので missing、Cloudflare ごと止まっているとき(画面でも印を取れない)は unavailable になる
  const token = readTurnstileToken(input.token) ?? ''
  const tokenGiven = typeof input.token === 'string' ? input.token.trim() !== '' : input.token !== null && input.token !== undefined
  const remoteip = clientIpFrom(input.headers)
  try {
    const res = await fetcher(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token, ...(remoteip ? { remoteip } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = (await res.json().catch(() => null)) as { 'error-codes'?: unknown; action?: unknown; hostname?: unknown } | null
    const outcome = judgeSiteverify({ status: res.status, body }, { action: input.action, hostnames: expectedHostnames(input.headers), tokenGiven })
    // 設定の誤り(鍵・ホスト名)に気づけるように、理由だけを残す
    if (outcome !== 'passed') console.warn('[turnstile]', input.action, outcome, res.status, JSON.stringify({ codes: body?.['error-codes'], action: body?.action, hostname: body?.hostname }))
    return outcome
  } catch (error) {
    console.error('[turnstile]', input.action, 'unavailable', error instanceof Error ? error.name : 'unknown')
    return 'unavailable'
  }
}
