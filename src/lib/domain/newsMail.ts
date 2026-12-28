// お知らせをメールでも送るときの決まり(純粋関数、#241。利用規約 第12条3項・第13条2項)
import type { NewsCategory } from '@/lib/constants/news'

export const NEWS_MAIL_AUDIENCES = ['OPTED_IN', 'ALL'] as const
// OPTED_IN = 「マイページ」でメールを受け取る設定の人 / ALL = メールアドレスを登録している全員(受け取りをオフにしている人にも送る)
export type NewsMailAudience = (typeof NEWS_MAIL_AUDIENCES)[number]

export function isNewsMailAudience(value: unknown): value is NewsMailAudience {
  return typeof value === 'string' && (NEWS_MAIL_AUDIENCES as readonly string[]).includes(value)
}

// メールで送れるのは、運営からの連絡だけ。参加団体・インタビュー・話題の紹介は送らない
// (Cloudflare Email Sending で送れるのは取引のメールだけで、読み物の一斉配信はできない。docs/operations.md §2.2)
export function isMailableNews(category: NewsCategory): boolean {
  return category === 'NOTICE' || category === 'MAINTENANCE'
}

export type NewsMailState = 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED'
// uncertain: 送れなかったか、届いたか分からない(2 通届くのを防ぐため、送り直さない)
export type NewsMailProgress = { sent: number; pending: number; uncertain: number }

// 送っている途中(SENDING)の行は、送り終わるか、この時間がたつまで「これから」に数える。過ぎたら、途中で止まったとみなす
export const NEWS_MAIL_STALE_MINUTES = 5

export function newsMailProgress(rows: readonly { state: NewsMailState; attemptedAt: string | null }[], now: Date): NewsMailProgress {
  const progress: NewsMailProgress = { sent: 0, pending: 0, uncertain: 0 }
  for (const r of rows) {
    if (r.state === 'SENT') progress.sent += 1
    else if (r.state === 'PENDING') progress.pending += 1
    else if (r.state === 'FAILED') progress.uncertain += 1
    else if (r.state === 'SENDING') {
      const stale = r.attemptedAt === null || now.getTime() - new Date(r.attemptedAt).getTime() > NEWS_MAIL_STALE_MINUTES * 60 * 1000
      progress[stale ? 'uncertain' : 'pending'] += 1
    }
  }
  return progress
}
