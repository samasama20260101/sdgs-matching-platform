import 'server-only'

// 手伝いの募集(#242)の知らせのメール。件名と本文は、ほかの知らせと同じ共通の文で、変えるのは開く先だけ(noticeEmail.ts)。
// 応募した人には、参加が決まったときも見送られたときも同じメールが届く(メールから結果が分からないようにする)
import { recruitmentsOpen } from '@/lib/recruitmentsOpen'
import { supabaseAdmin } from '@/lib/supabase/server'
import { notifyUsers } from './notifyUser'
import { notifyWithContact } from './organizationContact'
import { allowedByRateLimit } from './rateLimit'
import { pushesLast } from './webPush'

const BATCH = 200
type Job = { id: string; organization_id: string; created_by_user_id: string | null }

// 団体の宛先: 募集を出した人が今もメンバーならその人、いなければ管理者全員
async function recipientsOf(job: Job): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from('organization_memberships').select('user_id, role').eq('organization_id', job.organization_id).eq('status', 'ACTIVE')
  if (error) throw error
  const members = (data ?? []) as { user_id: string; role: string }[]
  const author = members.filter((m) => m.user_id === job.created_by_user_id)
  return (author.length > 0 ? author : members.filter((m) => m.role === 'OWNER')).map((m) => m.user_id)
}
// 応募した人の画面
const applicantsPage = (job: Job) => `/support/org/${job.organization_id}/recruitments/${job.id}`

// 団体の連絡先のメールにも送る
async function tellOrganization(job: Job, kind: 'RECRUIT_APPLIED' | 'RECRUIT_CANCELLED' | 'RECRUIT_SETTLE'): Promise<void> {
  await notifyWithContact(await recipientsOf(job), job.organization_id, kind, applicantsPage(job))
}

// 応募が続いたときに団体の受信箱を埋めないよう、同じ募集では 1 日 1 通まで。数えられないときは送る
export async function tellApplied(job: Job): Promise<void> {
  if (await allowedByRateLimit({ bucket: 'recruit-applied-mail', windowSeconds: 24 * 60 * 60, max: 1 }, job.id, true)) await tellOrganization(job, 'RECRUIT_APPLIED')
}

export const tellLeft = (job: Job): Promise<void> => tellOrganization(job, 'RECRUIT_CANCELLED')
export const tellDecided = async (userId: string): Promise<void> => { await notifyUsers([userId], 'RECRUIT_DECIDED') }

// まとめて取り消しになった分(退会・利用停止・団体の停止・中止)。DB が付けた印を取り出し、同時に消してから送る。
// 途中で止まった分は届かない(2 通届くより、1 通届かないほうを選ぶ。bulkMail と同じ)。取り出す前に止まった分は、毎日の処理が拾う
// 残りがなくなるまで、手伝いの日が近い順に BATCH 件ずつ送る。同じ人・同じ募集に知らせるのは 1 回だけ
// スマホへの通知は、全部のメールのあとにまとめて送る
export const sendRecruitmentNotices = (): Promise<number> => pushesLast(sendDue)

async function sendDue(): Promise<number> {
  const told = new Set<string>()
  const first = (key: string) => !told.has(key) && Boolean(told.add(key))
  for (let count = 0; ;) {
    const { data, error } = await supabaseAdmin.rpc('take_recruitment_notices', { p_limit: BATCH })
    if (error) throw error
    const due = data as { recruitment_id: string; user_id: string; due: 'PERSON' | 'ORGANIZATION' }[]
    count += due.length
    await notifyUsers(due.filter((n) => n.due === 'PERSON' && first(n.user_id)).map((n) => n.user_id), 'RECRUIT_DECIDED')
    const jobIds = due.filter((n) => n.due === 'ORGANIZATION' && first(n.recruitment_id)).map((n) => n.recruitment_id)
    if (jobIds.length > 0) {
      const { data: jobs, error: jobError } = await supabaseAdmin.from('recruitments').select('id, organization_id, created_by_user_id').in('id', jobIds)
      if (jobError) throw jobError
      const byId = new Map(((jobs ?? []) as Job[]).map((j) => [j.id, j]))
      for (const id of jobIds) {
        const job = byId.get(id)
        if (job) await tellOrganization(job, 'RECRUIT_CANCELLED').catch((e: unknown) => console.error('[recruitmentNotices] organization', e))
      }
    }
    if (due.length < BATCH) return count
  }
}

// 手伝いの日から 3 日たっても、来てくれたかの確定が残っている募集を、団体に 1 度だけ知らせる(確定しないまま 90 日たつと、本人に記録が付かないため)。
// 送った印は、取り出すときに DB が付ける。宛先は応募の知らせと同じで、団体の連絡先のメールにも送る(「メール」の通知は既定でオフなので、メンバーだけだと、だれにも届かない団体が出る)。
// 入口が閉じているあいだは、開いても画面が出ないので送らず、印も付けない(開けたあとの毎日の処理が送る)
export const sendSettleReminders = (): Promise<number> => pushesLast(sendUnsettled)

async function sendUnsettled(): Promise<number> {
  if (!recruitmentsOpen()) return 0
  for (let count = 0; ;) {
    const { data, error } = await supabaseAdmin.rpc('take_settle_reminders', { p_limit: BATCH })
    if (error) throw error
    const due = data as Job[]
    count += due.length
    for (const job of due) await tellOrganization(job, 'RECRUIT_SETTLE').catch((e: unknown) => console.error('[recruitmentNotices] settle', e))
    if (due.length < BATCH) return count
  }
}

// 応答のあと(after)で呼ぶ形。失敗しても、元の操作は取り消さない
export async function sendRecruitmentNoticesSoon(): Promise<void> {
  await sendRecruitmentNotices().catch((e: unknown) => console.error('[recruitmentNotices]', e))
}
