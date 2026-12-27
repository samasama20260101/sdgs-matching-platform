// 運営や毎日の処理がまとめて送るメール(返事のリマインド・お知らせ)の決まり(純粋関数、#241)
import type { DeployEnv } from '@/lib/deployEnv'

// Gmail などの別名(user+tag@example.com)は、元のアドレスと同じとみなす
const base = (address: string) => address.trim().toLowerCase().replace(/\+[^@]*@/, '@')

// 本番のほかでは、BULK_MAIL_TEST_TO(カンマ区切り)に書いたアドレスとその別名にだけ送る。書かなければだれにも送らない。
// Staging の DB にも実在の人のアドレスがあり、毎日の処理や「全員に送る」の試しが、その人たちに届くのを防ぐ
export function bulkMailAllows(address: string, env: DeployEnv, testTo: string | undefined): boolean {
  if (env === 'production') return true
  return (testTo ?? '').split(',').map(base).filter(Boolean).includes(base(address))
}

// SENT = 送った / RETRY = 送っていないと分かっている(あとでもう一度送ってよい) / FAILED = 送れなかったか、届いたか分からない(送り直さない)
export type MailResult = 'SENT' | 'RETRY' | 'FAILED'

// Cloudflare Email Sending の誤りのうち、受け付ける前に断られたもの(上限・準備中・差出人の設定)
const NOT_ACCEPTED = new Set([
  'E_RATE_LIMIT_EXCEEDED', 'E_DAILY_LIMIT_EXCEEDED', 'E_EMAIL_SENDING_NOT_READY', 'E_ACCOUNT_SUSPENDED',
  'E_SENDER_NOT_VERIFIED', 'E_SENDER_DOMAIN_NOT_AVAILABLE', 'E_SENDER_DOMAIN_NOT_CONFIGURED',
])

export function mailFailure(code: unknown): Exclude<MailResult, 'SENT'> {
  return typeof code === 'string' && NOT_ACCEPTED.has(code) ? 'RETRY' : 'FAILED'
}
