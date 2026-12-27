import 'server-only'

// 支え手への返事のリマインドを送る(#241)。JST 8:00〜20:00 に 1 時間ごとに動く(/api/cron/reply-reminders)。
// いつ送るかの決まりは src/lib/domain/replyReminder.ts。二重に送らないための記録は DB(migrations/v2_34):
//   - 宛先ごとに 1 日 1 通まで。送る前に記録を取り、取れなければ送らない。送っていないと分かっている誤りのときだけ、記録を戻して次の回に任せる
//   - 24 時間の知らせは、待っているやりとりごとに 1 回
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { planReplyReminder, type ReplyReminder } from '@/lib/domain/replyReminder'
import { mapInBatches } from '@/lib/concurrency'
import { keyedHash } from './keyedHash'
import { mayReceiveBulkMail, notifyReplyWaiting, openMailer, type SendGate } from './notifyUser'
import { notifyReplyWaitingToContact } from './organizationContact'
import { remindableWaits, type RemindableWait } from './replyWaits'

const KEEP_DAYS = 7
const CONTACT_CONCURRENCY = 5

function plansBy(waits: readonly RemindableWait[], key: 'userId' | 'organizationId', now: Date): Map<string, ReplyReminder> {
  const groups = new Map<string, RemindableWait[]>()
  for (const w of waits) {
    const id = w[key]
    if (id) groups.set(id, [...(groups.get(id) ?? []), w])
  }
  return new Map([...groups].flatMap(([id, group]) => {
    const plan = planReplyReminder(group, now)
    return plan ? [[id, plan] as const] : []
  }))
}

export async function sendReplyReminders(now = new Date()): Promise<{ waiting: number; targets: number; sent: number }> {
  const mailer = await openMailer()
  if (!mailer) return { waiting: 0, targets: 0, sent: 0 }
  const today = todayInTokyo(now)
  const { error: pruneError } = await supabaseAdmin.from('reply_reminder_mails').delete().lt('sent_on', todayInTokyo(new Date(now.getTime() - KEEP_DAYS * 24 * 60 * 60 * 1000)))
  if (pruneError) console.error('[reply-reminders] prune', pruneError)

  const waits = await remindableWaits()
  const members = plansBy(waits, 'userId', now)
  const organizations = plansBy(waits, 'organizationId', now)
  let sent = 0

  const gateFor = (planOf: (userId: string | null) => ReplyReminder): SendGate => async (to, userId) => {
    if (!mayReceiveBulkMail(to)) return null
    const claim = { sent_on: today, address_key: await keyedHash('reply-reminder', to.trim().toLowerCase()) }
    const { data, error } = await supabaseAdmin.from('reply_reminder_mails').upsert(claim, { onConflict: 'sent_on,address_key', ignoreDuplicates: true }).select('sent_on')
    if (error) throw error
    if ((data ?? []).length === 0) return null
    return async (mail) => {
      const result = await mailer.deliver(to, mail)
      if (result === 'RETRY') {
        await supabaseAdmin.from('reply_reminder_mails').delete().match(claim)
        return false
      }
      const done = planOf(userId).firstReminders.map((w) => ({ offer_id: w.offerId, message_id: w.messageId }))
      if (done.length > 0) {
        const { error: markError } = await supabaseAdmin.from('reply_reminders').upsert(done, { onConflict: 'offer_id,message_id', ignoreDuplicates: true })
        if (markError) console.error('[reply-reminders] mark', markError)
      }
      if (result === 'SENT') sent += 1
      return result === 'SENT'
    }
  }

  await notifyReplyWaiting(members, gateFor((userId) => members.get(userId!)!))
  // 団体の連絡先は、メンバーのあと。同じアドレスなら、メンバーに送った記録があるので 2 通にならない
  await mapInBatches([...organizations], CONTACT_CONCURRENCY, ([id, plan]) =>
    notifyReplyWaitingToContact(id, plan, gateFor(() => plan)).catch((e: unknown) => console.error('[reply-reminders] contact', e)))
  return { waiting: waits.length, targets: members.size + organizations.size, sent }
}
