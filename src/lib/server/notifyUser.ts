import 'server-only'

// 利用者への知らせ(メールとスマホへの通知)。どちらも、本人がオンにしているときだけ送る(既定はオフ)。ここはメールの側で、スマホへの通知は webPush.ts。
// 件名にも本文にも相談の中身・相手の名前を書かない(盤 17: DV などで端末やメールを見られる人を守る)。
// Cloudflare Email Sending の send_email バインディング(EMAIL、#166)で送る。鍵は要らない。
// バインディングか差出人(NOTIFY_FROM_EMAIL)がない環境(手元の next dev など)では何もしない
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { supabaseAdmin } from '@/lib/supabase/server'
import { senderForBinding, type Mailbox } from '@/lib/domain/mailbox'
import { buildNewOwnerEmail, buildNoticeEmail, buildNudgeEmail, buildCoordinatorMorningEmail, noticePath, nudgePath, type MorningSection, type Nudge } from './noticeEmail'
import { pushesLast, requestPush } from './webPush'
import { buildMatchEmail, buildReplyReminderEmail } from './buttonEmail'
import type { ReplyCounts } from '@/lib/domain/replyReminder'
import { mapInBatches } from '@/lib/concurrency'
import { mayBeNotified } from '@/lib/domain/notifiable'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { bulkMailAllows, mailFailure, type MailResult } from '@/lib/domain/bulkMail'
import { getDeployEnv } from '@/lib/deployEnv'

const NOTIFY_CONCURRENCY = 5

export type NoticeKind = 'NEW_OFFER' | 'NEW_MESSAGE' | 'RESOLVE_REPORTED' | 'CHOSEN' | 'INVITED' | 'LEAD' | 'REFERRAL_TOLD' | 'SUPPORTER_STOPPED' | 'RECRUIT_APPLIED' | 'RECRUIT_CANCELLED' | 'RECRUIT_DECIDED' | 'RECRUIT_MESSAGE' | 'RECRUIT_SETTLE'

// wrangler.jsonc の send_email。@cloudflare/workers-types を足さずに使う分だけ書く
interface SendEmailBinding {
  send(message: { from: string | Mailbox; to: string; subject: string; text: string; html?: string }): Promise<{ messageId: string }>
}

async function emailBinding(): Promise<SendEmailBinding | null> {
  try {
    const { env } = await getCloudflareContext({ async: true })
    return ((env as { EMAIL?: SendEmailBinding }).EMAIL) ?? null
  } catch {
    return null
  }
}

export type Mail = { subject: string; text: string; html?: string }
// send は送れたかを返す。deliver は、送れなかったときに、あとで送り直してよいか(RETRY)まで返す
export type Mailer = { origin: string; send: (to: string, mail: Mail) => Promise<boolean>; deliver: (to: string, mail: Mail) => Promise<MailResult> }

// 送り口。差出人かバインディングがない環境では null
export async function openMailer(): Promise<Mailer | null> {
  const from = senderForBinding(process.env.NOTIFY_FROM_EMAIL)
  const binding = from ? await emailBinding() : null
  if (!from || !binding) return null
  const deliver = (to: string, mail: Mail): Promise<MailResult> =>
    binding.send({ from, to, subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}) }).then(() => 'SENT' as const).catch((e: unknown) => {
      const code = (e as { code?: unknown })?.code
      console.error('[notify] send failed', code ?? '', e instanceof Error ? e.message : e)
      return mailFailure(code)
    })
  return {
    origin: process.env.APP_ORIGIN ?? 'https://app.samasama.site',
    send: async (to, mail) => (await deliver(to, mail)) === 'SENT',
    deliver,
  }
}

// まとめて送るメール(返事のリマインド・お知らせ・合う相談)を、この宛先に送ってよいか。本番のほかでは、試しの宛先だけ
export const mayReceiveBulkMail = (to: string) => bulkMailAllows(to, getDeployEnv(), process.env.BULK_MAIL_TEST_TO)

// 送る直前に宛先ごとに呼ぶ。送る処理を返せば送り、null を返せば送らない(1 日 1 通まで・本番のほかの宛先の制限など)
export type SendGate = (to: string, userId: string | null) => Promise<((mail: Mail) => Promise<boolean>) | null>

// optIn: 本人が「メール」をオンにしている人だけに送る(利用者への知らせ)。朝のメールは所属ごとの設定で決めるので、呼ぶ側で絞る。
// 返すのは送れたアドレス(団体の連絡先に同じものを 2 通送らないために使う。organizationContact.ts)
// onFail: 送るはずのメールを 1 通でも送れなかったときに呼ぶ(設定でメールを受け取らない人の分は、失敗ではない)
async function sendMails(userIds: string[], optIn: boolean, build: (locale: string, origin: string, userId: string) => Mail | null, gate?: SendGate, onFail?: () => void): Promise<string[]> {
  const ids = [...new Set(userIds.filter(Boolean))]
  const mailer = ids.length > 0 ? await openMailer() : null
  if (!mailer) return []
  // 受け取る設定と、宛先の人を並べて読む
  const [{ data: prefs, error: prefsError }, { data: users, error: usersError }] = await Promise.all([
    optIn ? supabaseAdmin.from('notification_prefs').select('user_id').in('user_id', ids).eq('email_enabled', true) : Promise.resolve({ data: ids.map((id) => ({ user_id: id })), error: null }),
    supabaseAdmin.from('users').select('id, auth_user_id, locale, withdrawn_at, is_suspended').in('id', ids),
  ])
  if (prefsError || usersError) {
    console.error('[notify] recipients', prefsError ?? usersError)
    onFail?.()
  }
  const enabled = new Set((prefs ?? []).map((p) => p.user_id as string))
  const targets = (users ?? []).filter((u) => enabled.has(u.id as string) && mayBeNotified(u))
  return deliverMails(mailer, targets as MailTarget[], build, gate, onFail)
}

export type MailTarget = { id: string; auth_user_id: string; locale: string }

async function deliverMails(mailer: Mailer, targets: readonly MailTarget[], build: (locale: string, origin: string, userId: string) => Mail | null, gate?: SendGate, onFail?: () => void): Promise<string[]> {
  // 1 人ずつ待つと、after() の 30 秒(Workers)に収まらないことがある。数人ずつ並べて送る
  const sent = await mapInBatches(targets, NOTIFY_CONCURRENCY, async (u) => {
    const mail = build(u.locale, mailer.origin, u.id)
    if (!mail) return null
    // 1 人のアドレスを読めなくても、ほかの人の分は続ける
    const to = await supabaseAdmin.auth.admin.getUserById(u.auth_user_id).then(({ data, error }) => {
      if (error) throw error
      return data.user?.email
    }).catch((e: unknown) => {
      console.error('[notify] address', e instanceof Error ? e.message : 'unknown')
      onFail?.()
      return undefined
    })
    if (!to) return null
    const send = gate ? await gate(to, u.id) : (m: Mail) => mailer.send(to, m)
    if (!send) return null
    if (await send(mail)) return to
    onFail?.()
    return null
  })
  return sent.filter((to): to is string => to !== null)
}

// メールを送り、スマホへの通知を頼む。通知は、メールをオフにしている人・メールの送り口がない環境にも届く。
// 返すのはメールの結果だけ(onFail も、メールを送れなかったときだけ)。通知を送るのはメールのあと(pushesLast)
function withPush(userIds: string[], path: string, mails: () => Promise<string[]>): Promise<string[]> {
  return pushesLast(() => {
    requestPush(userIds, path)
    return mails()
  })
}

// path: 開く先。渡さなければ、種類ごとの決まった画面
export async function notifyUsers(userIds: string[], kind: NoticeKind, path: string = noticePath(kind), onFail?: () => void): Promise<string[]> {
  return withPush(userIds, path, () => sendMails(userIds, true, (locale, origin) => buildNoticeEmail(locale, kind, origin, undefined, path), undefined, onFail))
}

// 返事のリマインド(#241)。本人が「メール」をオンにしている支え手だけ。送ってよいかと記録は gate(replyReminders.ts)が持つ
export async function notifyReplyWaiting(counts: ReadonlyMap<string, ReplyCounts>, gate: SendGate): Promise<void> {
  await sendMails([...counts.keys()], true, (locale, origin, userId) => buildReplyReminderEmail(locale, counts.get(userId)!, origin), gate)
}

// 合う相談の件数を知らせる朝のメール(matchMail.ts)。返すのは送れた数。
// 相談に印を付けたあとで呼ぶので、宛先は呼ぶ側が先に読んで渡す(ここで読めないと、その日の分がだれにも届かずに終わる)
export async function notifyMatches(mailer: Mailer, targets: readonly (MailTarget & { count: number })[]): Promise<number> {
  const counts = new Map(targets.map((u) => [u.id, u.count]))
  const gate: SendGate = async (to) => (mayReceiveBulkMail(to) ? (mail) => mailer.send(to, mail) : null)
  return (await deliverMails(mailer, targets, (locale, origin, userId) => buildMatchEmail(locale, counts.get(userId)!, origin), gate)).length
}

// コーディネーターから声がかかった支援団体のメンバーへ(#212)。相談の番号とコーディネーターの団体名だけで、相談の内容は書かない(スマホへの通知には、番号と団体名も書かない)
export async function notifyNudged(userIds: string[], nudge: Nudge): Promise<string[]> {
  return withPush(userIds, nudgePath(nudge), () => sendMails(userIds, true, (locale, origin) => buildNudgeEmail(locale, nudge, origin)))
}

// ただ 1 人の管理者が退会し、次の管理者に選ばれた人へ(#224)。役割が変わる知らせなので、メールをオンにしていなくても送る
export async function notifyNewOwner(userId: string, organization: { id: string; name: string }): Promise<void> {
  await sendMails([userId], false, (locale, origin) => buildNewOwnerEmail(locale, organization, origin))
}

// 朝のメール(#212)。件数だけを書く。受け取るかは所属ごとの設定(organization_memberships.coordinator_mail_enabled)
export async function sendCoordinatorMorning(sections: Map<string, MorningSection[]>): Promise<number> {
  return (await sendMails([...sections.keys()], false, (locale, origin, userId) => buildCoordinatorMorningEmail(locale, sections.get(userId) ?? [], origin))).length
}

// 相談する側(本人の相談の持ち主・会社と地域の相談の担当者)
export async function consulteeUserIds(caseId: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('cases').select('owner_user_id, assignee_user_id').eq('id', caseId).maybeSingle()
  return [data?.owner_user_id, data?.assignee_user_id].filter((v): v is string => Boolean(v))
}

// 選ばれた支え手(団体は、その相談を受け持つメンバー。#118)
export async function chosenSupporterUserIds(caseId: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('offers').select('created_by_user_id, supporter_user_id').eq('case_id', caseId).eq('status', 'ACCEPTED')
  return (data ?? []).map((o) => offerMemberUserId({ supporter_user_id: o.supporter_user_id as string | null, created_by_user_id: o.created_by_user_id as string | null })).filter((v): v is string => Boolean(v))
}
