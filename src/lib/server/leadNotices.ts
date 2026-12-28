import 'server-only'

// 主担当(中心の支え手)を引き継いだ支え手に知らせる(プライバシーポリシー 第2条6項)。
// 引き継ぎは DB が 6 つの表の trigger からも行うので(migrations/v2_41)、引き継いだ印を DB が付け(v2_47)、ここで取り出して送る。
// 印は、取り出すときに DB が「知らせた」にする。途中で止まった分は届かない(2 通届くより、1 通届かないほうを選ぶ。bulkMail と同じ)
import { supabaseAdmin } from '@/lib/supabase/server'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { notifyWithContact } from './organizationContact'

type Handover = { supporter_user_id: string | null; created_by_user_id: string | null; supporter_organization_id: string | null }

// 返すのは、取り出した引き継ぎの数。1 回に 200 件までで、残りは次の毎時の処理が送る。
// 同じ団体・同じ人が一度にいくつも引き継いでも、メールは 1 通(中身はどれも「新しい通知があります」)
export async function sendLeadNotices(): Promise<number> {
  const { data, error } = await supabaseAdmin.rpc('take_lead_notices')
  if (error) throw error
  const handovers = data as Handover[]
  const people = new Map<string | null, string[]>()
  for (const h of handovers) {
    const member = offerMemberUserId(h)
    people.set(h.supporter_organization_id, [...(people.get(h.supporter_organization_id) ?? []), ...(member ? [member] : [])])
  }
  for (const [organizationId, userIds] of people) {
    await notifyWithContact(userIds, organizationId, 'LEAD').catch((e: unknown) => console.error('[leadNotices] send', e))
  }
  return handovers.length
}

// 応答のあと(after)で呼ぶ形。失敗しても、毎時の処理(/api/cron/lead-notices)が拾う
export async function sendLeadNoticesSoon(): Promise<void> {
  await sendLeadNotices().catch((e: unknown) => console.error('[leadNotices]', e))
}
