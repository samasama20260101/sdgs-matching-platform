// 支え手への返事のリマインドの決まり(純粋関数、#241、2026-12-25 の会議)。
//   - 返事の目安は 3 営業日。相談者のメッセージを受けた日の次の営業日を 1 日目と数え、3 日目が終わったら「過ぎた」(営業日は businessDays.ts)
//   - 24 時間返事がないときに 1 回、3 営業日を過ぎたら 1 日 1 回、メールで知らせる
//   - 送るのは営業日だけ(2026-12-27 岡本さん)。休みの日に 24 時間たった分は、次の営業日の最初の回に送る
//   - 1 つの宛先に送るのは 1 日 1 通まで。待っている相談が何件あっても、件数にまとめる
import { businessDaysEnd, isBusinessDayAt } from './businessDays'

export const REPLY_BUSINESS_DAYS = 3
export const FIRST_REMINDER_HOURS = 24

export function isReplyOverdue(since: string, now: Date): boolean {
  return now.getTime() >= businessDaysEnd(new Date(since), REPLY_BUSINESS_DAYS).getTime()
}

export function isFirstReminderDue(since: string, now: Date): boolean {
  return now.getTime() - new Date(since).getTime() >= FIRST_REMINDER_HOURS * 60 * 60 * 1000
}

// 返事を待っている 1 件。firstReminded: 24 時間の知らせをもう送った
export type ReplyWait = { offerId: string; messageId: string; since: string; firstReminded: boolean }
export type ReplyCounts = { waiting: number; overdue: number }
// firstReminders: この知らせで 24 時間の知らせを済ませたことになるやりとり
export type ReplyReminder = ReplyCounts & { firstReminders: ReplyWait[] }

// 1 つの宛先に、いま送るもの。営業日でない日と、送る理由(24 時間の知らせがまだ・3 営業日を過ぎた)が 1 件もないときは null
export function planReplyReminder(waits: readonly ReplyWait[], now: Date): ReplyReminder | null {
  if (!isBusinessDayAt(now)) return null
  const overdue = waits.filter((w) => isReplyOverdue(w.since, now)).length
  const firstReminders = waits.filter((w) => !w.firstReminded && isFirstReminderDue(w.since, now))
  return overdue > 0 || firstReminders.length > 0 ? { waiting: waits.length, overdue, firstReminders } : null
}
