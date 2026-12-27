import 'server-only'

// 支え手の返事を待っているやりとり(#241)。待っている時間の数え方は DB の open_reply_waits(migrations/v2_34)、目安と知らせの決まりは src/lib/domain/replyReminder.ts。
// やりとりの文は読まない
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { supportStanding } from '@/lib/domain/coordinator'
import type { ReplyWait } from '@/lib/domain/replyReminder'
import { supporterCaseAccess, type CaseForVisibility, type SupporterFace } from '@/lib/domain/visibility'
import { mapInBatches } from '@/lib/concurrency'
import { loadContractPeriods } from './coordinatorContracts'

export type OpenReplyWait = {
  offer_id: string
  case_id: string
  message_id: string
  waiting_since: string
  supporter_kind: 'ORGANIZATION' | 'INDIVIDUAL'
  supporter_user_id: string | null
  created_by_user_id: string | null
  supporter_organization_id: string | null
}

export async function openReplyWaits(caseIds: readonly string[]): Promise<OpenReplyWait[]> {
  if (caseIds.length === 0) return []
  const { data, error } = await supabaseAdmin.rpc('open_reply_waits', { p_case_ids: [...caseIds] })
  if (error) throw error
  return (data ?? []) as OpenReplyWait[]
}

// PostgREST は 1 回に 1,000 行までしか返さないので、続きを読む
const PAGE = 1000
async function allOpenReplyWaits(): Promise<OpenReplyWait[]> {
  const all: OpenReplyWait[] = []
  for (;;) {
    const { data, error } = await supabaseAdmin.rpc('open_reply_waits', { p_case_ids: null }).range(all.length, all.length + PAGE - 1)
    if (error) throw error
    all.push(...((data ?? []) as OpenReplyWait[]))
    if ((data ?? []).length < PAGE) return all
  }
}

// id が多いと URL が長くなりすぎるので、分けて読む
async function byIds<T>(ids: readonly (string | null)[], read: (ids: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))]
  const chunks = Array.from({ length: Math.ceil(unique.length / 100) }, (_, i) => unique.slice(i * 100, (i + 1) * 100))
  return (await mapInBatches(chunks, 3, async (chunk) => {
    const { data, error } = await read(chunk)
    if (error) throw error
    return (data ?? []) as T[]
  })).flat()
}

type UserRow = { id: string; age_years: number | null; age_base_date: string | null; is_suspended: boolean | null; withdrawn_at: string | null }

// リマインドを送る相手。userId = 受け持つメンバー(個人の支え手は本人) / organizationId = 団体(連絡先のメールに送る)
export type RemindableWait = ReplyWait & { userId: string | null; organizationId: string | null }

// いまその相談を開ける支え手の分だけを返す(止めた団体・抜けたメンバー・18 歳未満になった登録などには送らない)
export async function remindableWaits(): Promise<RemindableWait[]> {
  const waits = await allOpenReplyWaits()
  if (waits.length === 0) return []
  const today = todayInTokyo()
  const memberIds = waits.map((w) => (w.supporter_kind === 'INDIVIDUAL' ? w.supporter_user_id : offerMemberUserId(w)))
  const orgIds = waits.map((w) => w.supporter_organization_id)
  const [cases, orgs, contracts, memberships, profiles, users, reminded] = await Promise.all([
    byIds<CaseForVisibility & { id: string }>(waits.map((w) => w.case_id), (ids) => supabaseAdmin.from('cases').select('id, status, visibility, subject_type, subject_organization_id, owner_user_id, assignee_user_id, is_sensitive, is_minor, consultee_withdrawn_at').in('id', ids)),
    byIds<{ id: string; vetting_status: string }>(orgIds, (ids) => supabaseAdmin.from('organizations').select('id, vetting_status').in('id', ids).eq('status', 'ACTIVE')),
    loadContractPeriods([...new Set(orgIds.filter((v): v is string => Boolean(v)))]),
    byIds<{ organization_id: string; user_id: string }>(orgIds, (ids) => supabaseAdmin.from('organization_memberships').select('organization_id, user_id').in('organization_id', ids).eq('status', 'ACTIVE')),
    byIds<{ user_id: string; status: string }>(memberIds, (ids) => supabaseAdmin.from('supporter_profiles').select('user_id, status').in('user_id', ids)),
    byIds<UserRow>(memberIds, (ids) => supabaseAdmin.from('users').select('id, age_years, age_base_date, is_suspended, withdrawn_at').in('id', ids)),
    byIds<{ offer_id: string; message_id: string }>(waits.map((w) => w.offer_id), (ids) => supabaseAdmin.from('reply_reminders').select('offer_id, message_id').in('offer_id', ids)),
  ])
  const caseById = new Map(cases.map((c) => [c.id, c]))
  const active = new Set(users.filter((u) => !u.is_suspended && !u.withdrawn_at && canSupportAtAge(currentAge(u.age_years, u.age_base_date, today))).map((u) => u.id))
  const isMember = new Set(memberships.map((m) => `${m.organization_id} ${m.user_id}`))
  const isReminded = new Set(reminded.map((r) => `${r.offer_id} ${r.message_id}`))

  return waits.flatMap((w): RemindableWait[] => {
    const c = caseById.get(w.case_id)
    if (!c) return []
    // 2段階認証がまだの人(LOCKED)にも送る。開くときに確かめてもらう
    const opens = (face: SupporterFace) => ['FULL', 'LOCKED'].includes(supporterCaseAccess(c, face, { involved: true, supporting: true, requireMfaForSensitive: true }))
    const wait = { offerId: w.offer_id, messageId: w.message_id, since: w.waiting_since, firstReminded: isReminded.has(`${w.offer_id} ${w.message_id}`) }
    if (w.supporter_kind === 'INDIVIDUAL') {
      const userId = w.supporter_user_id
      const profile = profiles.find((p) => p.user_id === userId)
      if (!userId || !profile || !active.has(userId) || !opens({ kind: 'INDIVIDUAL', userId, profileActive: profile.status !== 'SUSPENDED' })) return []
      return [{ ...wait, userId, organizationId: null }]
    }
    const org = orgs.find((o) => o.id === w.supporter_organization_id)
    if (!org) return []
    const standing = supportStanding(org.vetting_status, contracts.get(org.id) ?? [], today)
    const opensAs = (userId: string) => opens({ kind: 'ORGANIZATION', userId, organizationId: org.id, organizationApproved: standing.canSupport, keepsOngoing: standing.keepsOngoing, membershipActive: true, mfaVerified: false })
    if (!opensAs('')) return []
    const member = offerMemberUserId(w)
    const userId = member && active.has(member) && isMember.has(`${org.id} ${member}`) && opensAs(member) ? member : null
    return [{ ...wait, userId, organizationId: org.id }]
  })
}
