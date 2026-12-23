// ボットよけ(Cloudflare Turnstile、#225)の決まり。画面とサーバーの両方から使う純粋関数だけを置く。
//   - 守る所は 3 つ: ログインのコードの送信(Supabase Auth の CAPTCHA が断る)、ログインしていない人のお問い合わせ、体験ページの分類
//   - ログインした人が相談を届けるときには出さない
//   - 確認の部品や Cloudflare が動かないときに、相談する人を締め出さない。断るのは、偽物・使用済みの印のとき。
//     印がないとき(部品が動かない端末)は、ログインは Auth が断り、体験は表示例にし、お問い合わせは少ない別枠で受ける
// 仕様: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

// 印を取った場所。Cloudflare が確かめの答えに返すので、ほかの場所で取った印を使い回せない(英数字・_・- で 32 字まで)
export type TurnstileAction = 'login' | 'contact' | 'trial'

export const TURNSTILE_TOKEN_MAX = 2048

// passed: 確かめた / missing: 印がない(部品が動かない端末) / rejected: 偽物・使用済み・別の場所の印 / unavailable: Cloudflare に聞けない・こちらの設定の誤り / disabled: 鍵を入れていない
export type TurnstileOutcome = 'passed' | 'missing' | 'rejected' | 'unavailable' | 'disabled'

// 画面から届いた値のうち、確かめに出してよい印だけを返す
export function readTurnstileToken(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const token = value.trim()
  return token && token.length <= TURNSTILE_TOKEN_MAX ? token : null
}

// こちらの秘密の鍵の誤り。送った人のせいではないので、断らずに「聞けなかった」とする
const CONFIG_ERRORS = ['missing-input-secret', 'invalid-input-secret']

// siteverify の答えの読み方。body は JSON として読めなければ null。
// tokenGiven: 画面から何か届いていたか(長すぎるなど、確かめに出せない値でも true。印がない人と同じには扱わない)
export function judgeSiteverify(
  response: { status: number; body: unknown },
  expected: { action: TurnstileAction; hostnames: readonly string[]; tokenGiven: boolean },
): 'passed' | 'missing' | 'rejected' | 'unavailable' {
  if (response.status >= 500 || response.status === 429) return 'unavailable'
  if (typeof response.body !== 'object' || response.body === null) return 'unavailable'
  const body = response.body as { success?: unknown; 'error-codes'?: unknown; action?: unknown; hostname?: unknown }
  if (body.success === true) {
    return body.action === expected.action && typeof body.hostname === 'string' && expected.hostnames.includes(body.hostname) ? 'passed' : 'rejected'
  }
  const codes = Array.isArray(body['error-codes']) ? body['error-codes'] : []
  if (codes.some((c) => c === 'internal-error' || CONFIG_ERRORS.includes(String(c)))) return 'unavailable'
  return codes.includes('missing-input-response') && !expected.tokenGiven ? 'missing' : 'rejected'
}

// お問い合わせは最後の受け皿なので、Cloudflare に聞けないときは通す(回数の上限で守る)。
// 印がないとき(広告よけなどで部品が動かない端末)も、少ない別枠(acceptUnchecked)で受ける。ここで断ると、
// ログインのコードも受け取れない人の行き先がなくなる
export type ContactDecision = 'accept' | 'acceptUnchecked' | 'refuse'

export function contactDecision(outcome: TurnstileOutcome): ContactDecision {
  if (outcome === 'rejected') return 'refuse'
  return outcome === 'missing' ? 'acceptUnchecked' : 'accept'
}

// 体験ページは表示例を出せるので、確かめられないときは AI を使わない
export function trialMayUseAi(outcome: TurnstileOutcome): boolean {
  return outcome === 'passed' || outcome === 'disabled'
}

// 部品がエラーを返したとき、部品の自動のやり直しに任せてよいか。サイトキー・ドメイン・端末の時計の誤りは、待っても直らない
// https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/
export function isRetryableWidgetError(code: unknown): boolean {
  const text = String(code)
  if (text === '110600' || text === '110620') return true
  return !/^(110|200100|400)/.test(text)
}

// ログインのコードの送信を、Supabase Auth がボットよけの理由で断ったか。
// 印がない・偽物は captcha_failed(400)、Supabase が Cloudflare に聞けないときは 500 で、文にだけ captcha と書かれる
export function isCaptchaError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false
  return err.code === 'captcha_failed' || /captcha/i.test(err.message ?? '')
}

// 確認ができなかったときに勧める、ほかのログインの方法。その画面に出ているものだけを言う(messages の select の値)
export function otherLoginMethods(shown: { google: boolean; line: boolean }): 'both' | 'google' | 'line' | 'none' {
  if (shown.google && shown.line) return 'both'
  return shown.google ? 'google' : shown.line ? 'line' : 'none'
}
