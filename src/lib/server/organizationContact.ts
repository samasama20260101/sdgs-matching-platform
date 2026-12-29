import 'server-only'

// メンバーへの知らせを、支援団体の連絡先のメール(organizations.contact_email)にも送る(#229)。
//   - 送るのは、いま支えられる団体だけ(運営が承認した団体と契約中のコーディネーター。止めた・閉じた団体と、相談のためだけの団体には送らない)
//     引き継ぎ前の代理の相談の知らせだけは、契約が終わった団体にも送る(その相談は続けて開けるため)
//   - 止め方は、団体のページで連絡先のメールを消すこと(個人の「メール」の設定は見ない)
//   - やりとりの 1 通ごとの知らせ(NEW_MESSAGE・RECRUIT_MESSAGE)は送らない。まとめて送る仕組みがなく、部署のアドレスに何通も届いてしまう
import { supabaseAdmin } from '@/lib/supabase/server'
import { consulteeOrganizationId, contactAddress, isUnhandedProxy } from '@/lib/domain/organizationContact'
import type { ReplyCounts } from '@/lib/domain/replyReminder'
import { buildReplyReminderEmail } from './buttonEmail'
import { buildNoticeEmail, buildNudgeEmail, type ContactOf } from './noticeEmail'
import { consulteeUserIds, notifyNudged, notifyUsers, openMailer, type Mail, type NoticeKind, type SendGate } from './notifyUser'
import { organizationsAbleToSupport, organizationsHoldingProxies } from './offerStanding'
import { pushesLast } from './webPush'

type ContactNoticeKind = Exclude<NoticeKind, 'NEW_MESSAGE' | 'RECRUIT_MESSAGE'>

async function sendToContact(organizationId: string | null, alreadySent: readonly string[], build: (locale: string, origin: string, contactOf: ContactOf) => Mail, { gate, able = organizationsAbleToSupport, onFail }: { gate?: SendGate; able?: typeof organizationsAbleToSupport; onFail?: () => void } = {}): Promise<void> {
  if (!organizationId) return
  const mailer = await openMailer()
  if (!mailer) return
  const { data: org, error } = await supabaseAdmin.from('organizations').select('name, contact_email').eq('id', organizationId).maybeSingle()
  if (error) throw error
  const to = contactAddress((org?.contact_email as string | null | undefined) ?? null, alreadySent)
  if (!to || !(await able([organizationId])).has(organizationId)) return
  // 団体は言語の設定を持たないので、管理の人(いちばん前からいる人)の言語で書く
  const { data: owner } = await supabaseAdmin
    .from('organization_memberships')
    .select('users!organization_memberships_user_id_fkey(locale)')
    .eq('organization_id', organizationId).eq('status', 'ACTIVE').eq('role', 'OWNER')
    .order('joined_at', { ascending: true }).limit(1).maybeSingle()
  const locale = (owner?.users as unknown as { locale?: string } | null)?.locale ?? 'ja'
  const send = gate ? await gate(to, null) : (mail: Mail) => mailer.send(to, mail)
  if (send && !(await send(build(locale, mailer.origin, { id: organizationId, name: org?.name as string })))) onFail?.()
}

// メンバーへの知らせが失敗しても、連絡先には送る。スマホへの通知は、連絡先のメールのあと
function withContact(members: () => Promise<string[]>, organizationId: string | null, build: (locale: string, origin: string, contactOf: ContactOf) => Mail, able?: typeof organizationsAbleToSupport, onFail?: () => void): Promise<void> {
  return pushesLast(async () => {
    const sent = await members().catch((e) => { console.error('[notify] members', e); onFail?.(); return [] as string[] })
    await sendToContact(organizationId, sent, build, { able, onFail })
  })
}

export function notifyWithContact(userIds: string[], organizationId: string | null, kind: ContactNoticeKind, path?: string, able?: typeof organizationsAbleToSupport, onFail?: () => void): Promise<void> {
  return withContact(() => notifyUsers(userIds, kind, path, onFail), organizationId, (locale, origin, org) => buildNoticeEmail(locale, kind, origin, org, path), able, onFail)
}

// 相談する側への知らせ(申し出・解決の報告・運営が団体に伝えたこと)。団体の相談と、引き継ぐ前の代理の相談では、その団体の連絡先にも送る
// onFail: 送れなかったメールがあるときに呼ぶ
export async function notifyConsultees(caseId: string, kind: ContactNoticeKind, onFail?: () => void): Promise<void> {
  const [userIds, { data: c, error }] = await Promise.all([
    consulteeUserIds(caseId),
    supabaseAdmin.from('cases').select('owner_user_id, subject_organization_id, proxy_organization_id').eq('id', caseId).maybeSingle(),
  ])
  if (error) {
    console.error('[notify] case', error)
    onFail?.()
  }
  await notifyWithContact(userIds, c ? consulteeOrganizationId(c) : null, kind, undefined, c && isUnhandedProxy(c) ? organizationsHoldingProxies : undefined, onFail)
}

export function notifyNudgedWithContact(userIds: string[], nudge: Parameters<typeof notifyNudged>[1]): Promise<void> {
  return withContact(() => notifyNudged(userIds, nudge), nudge.organizationId, (locale, origin, org) => buildNudgeEmail(locale, nudge, origin, org))
}

// 返事のリマインド(#241)。その団体が受け持つ相談の件数を送る。メンバーと同じアドレスに 2 通送らないことは gate(1 つの宛先に 1 日 1 通)が守る
export function notifyReplyWaitingToContact(organizationId: string, counts: ReplyCounts, gate: SendGate): Promise<void> {
  return sendToContact(organizationId, [], (locale, origin, org) => buildReplyReminderEmail(locale, counts, origin, org), { gate })
}
