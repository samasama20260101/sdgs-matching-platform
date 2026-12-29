import 'server-only'

// 主担当(中心の支え手)を引き継いだ支え手に知らせる(プライバシーポリシー 第2条6項)。
// 引き継ぎは DB が 6 つの表の trigger からも行うので(migrations/v2_41)、引き継いだ印を DB が付け(v2_47)、ここで取り出して送る。
// 印は、取り出すときに DB が「知らせた」にする。途中で止まった分は届かない(2 通届くより、1 通届かないほうを選ぶ。bulkMail と同じ)
import { supabaseAdmin } from '@/lib/supabase/server'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { mayBeNotified } from '@/lib/domain/notifiable'
import { notifyUsers } from './notifyUser'
import { notifyWithContact } from './organizationContact'
import { byIds } from './readAll'
import { pushesLast } from './webPush'

// 1 回に取り出す数。印を付けてから送るので、Workers が応答のあとの処理を打ち切ると(30 秒)、取り出した分は届かない。少しずつ取り出して送る
const TAKE = 20

type Handover = { supporter_user_id: string | null; created_by_user_id: string | null; supporter_organization_id: string | null }

// 担当者が退会・利用停止で知らせを受け取れない団体では、代わりに動ける管理者の全員に送る(連絡先のメールがない団体で、だれにも届かないまま終わらないように)
// 取り出した分には、もう印が付いている。読めないときは、担当者のままで送る
async function membersToTell(handovers: readonly Handover[]): Promise<Map<string | null, string[]>> {
  const memberIds = handovers.map(offerMemberUserId)
  const failed = (e: unknown) => { console.error('[leadNotices] recipients', e); return null }
  const users = await byIds<{ id: string; withdrawn_at: string | null; is_suspended: boolean | null }>(memberIds, (ids) => supabaseAdmin.from('users').select('id, withdrawn_at, is_suspended').in('id', ids)).catch(failed)
  const reachable = new Set<string | null>(users ? users.filter(mayBeNotified).map((u) => u.id) : memberIds)
  const unattended = handovers.flatMap((h, i) => (reachable.has(memberIds[i]) ? [] : [h.supporter_organization_id]))
  // 利用停止・退会の管理者は、送る処理(notifyUsers)が除く
  const owners = await byIds<{ organization_id: string; user_id: string }>(unattended, (ids) => supabaseAdmin.from('organization_memberships').select('organization_id, user_id').in('organization_id', ids).eq('role', 'OWNER').eq('status', 'ACTIVE')).catch(failed) ?? []
  const people = new Map<string | null, string[]>()
  handovers.forEach((h, i) => {
    const member = memberIds[i]
    const to = member !== null && reachable.has(member) ? [member] : owners.filter((o) => o.organization_id === h.supporter_organization_id).map((o) => o.user_id)
    people.set(h.supporter_organization_id, [...(people.get(h.supporter_organization_id) ?? []), ...to])
  })
  return people
}

// 引き継ぎがなくなるまで、少しずつ取り出して送る。返すのは、取り出した引き継ぎの数。
// スマホへの通知は、全部の団体のメールのあとにまとめて送る(1 団体ずつ待つと、打ち切られた分のメールが届かない)。
// 同じ団体・同じ人が一度にいくつも引き継いでも、メールは 1 通(中身はどれも「新しい通知があります」)
export const sendLeadNotices = (): Promise<number> => pushesLast(sendAll)

async function sendAll(): Promise<number> {
  const told = new Map<string | null, Set<string>>()
  for (let taken = 0; ;) {
    const { data, error } = await supabaseAdmin.rpc('take_lead_notices', { p_limit: TAKE })
    if (error) throw error
    const handovers = data as Handover[]
    for (const [organizationId, userIds] of await membersToTell(handovers)) {
      const before = told.get(organizationId)
      const fresh = [...new Set(userIds)].filter((id) => !before?.has(id))
      told.set(organizationId, new Set([...(before ?? []), ...fresh]))
      // 団体の連絡先に送るのは、その団体の 1 回目だけ
      await (before ? notifyUsers(fresh, 'LEAD') : notifyWithContact(fresh, organizationId, 'LEAD')).catch((e: unknown) => console.error('[leadNotices] send', e))
    }
    taken += handovers.length
    if (handovers.length < TAKE) return taken
  }
}

// 応答のあと(after)で呼ぶ形。失敗しても、毎時の処理(/api/cron/lead-notices)が拾う
export async function sendLeadNoticesSoon(): Promise<void> {
  await sendLeadNotices().catch((e: unknown) => console.error('[leadNotices]', e))
}
