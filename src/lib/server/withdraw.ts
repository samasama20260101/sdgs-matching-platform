import 'server-only'

// 退会(v2.0)の本体。DB の withdraw_person(migrations/v2_29)が団体・相談・個人情報をまとめて片付け(やりとりは消し、相談の題・本文と社会貢献の記録は、今の規約に同意していて、消すと選んでいない人の分だけ残す)、続けて Auth のアカウント(メール)と
// Storage のファイルを消す。/api/me/withdraw(LINE がつながっていない人・LINE に入れない人)と /api/me/line/complete(LINE に入り直した人)の両方から使う。
// LINE の権限の取り消しは、withdraw_person が通ったあと・Auth のアカウントを消す前に呼び出し側が行う。
// Auth と Storage で消し残したものは DB に印が残り、毎日の処理(retryWithdrawalLeftovers)が消し直す
import { after } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { mapInBatches } from '@/lib/concurrency'
import { isSupporterPurpose } from '@/lib/domain/publicSupporter'
import { organizationsToSettle, type OrganizationToLeave, type Successors, type WithdrawErasure, type WithdrawOrganization } from '@/lib/domain/withdraw'
import { notifyNewOwner } from '@/lib/server/notifyUser'
import { notifyOps } from '@/lib/server/opsNotify'
import { retryDeadlock } from '@/lib/server/retryDeadlock'
import { escalateUnmatchedCases } from '@/lib/server/unmatchedCases'
import type { OpsCaseRef } from '@/lib/server/opsNotifyFormat'

// 団体の id → 次の管理の人の organization_memberships.id
export const successorsSchema = z.record(z.uuid(), z.uuid()).default({})

// consultations = 自分の相談の数(閉じることになる会社・地域の相談も含む)。
// eraseAll = 今の規約に同意していないので、相談の内容も社会貢献の記録もすべて消える(本人は選べない)
export type WithdrawPreview = { openCases: number; consultations: number; organizations: WithdrawOrganization[]; eraseAll: boolean }

// 退会の画面に出すもの: 取り下げになる相談の数・自分の相談の数と、次の管理の人を選ぶ・閉じることになる団体
export async function withdrawPreview(appUserId: string, eraseAll: boolean): Promise<WithdrawPreview> {
  const { data: mine, error } = await supabaseAdmin
    .from('organization_memberships')
    .select('role, organizations!inner(id, name, status, application)')
    .eq('user_id', appUserId)
    .eq('status', 'ACTIVE')
    .neq('organizations.status', 'ARCHIVED')
  if (error) throw error
  const orgs = (mine ?? []).map((m) => ({ myRole: m.role as 'OWNER' | 'MEMBER', ...(m.organizations as unknown as { id: string; name: string; application: unknown }) }))
  type Member = { id: string; organization_id: string; role: 'OWNER' | 'MEMBER'; users: { display_name: string; is_suspended: boolean | null; withdrawn_at: string | null } }
  const { data: members, error: mError } = orgs.length > 0
    ? await supabaseAdmin
      .from('organization_memberships')
      .select('id, organization_id, role, users!organization_memberships_user_id_fkey!inner(display_name, is_suspended, withdrawn_at)')
      .in('organization_id', orgs.map((o) => o.id))
      .eq('status', 'ACTIVE')
      .neq('user_id', appUserId)
      .order('joined_at', { ascending: true })
    : { data: [], error: null }
  if (mError) throw mError
  const organizations = organizationsToSettle(orgs.map((o): OrganizationToLeave => ({
    id: o.id,
    name: o.name,
    supporter: isSupporterPurpose(o.application),
    myRole: o.myRole,
    others: ((members ?? []) as unknown as Member[])
      .filter((m) => m.organization_id === o.id)
      .map((m) => ({ membershipId: m.id, name: m.users.display_name, role: m.role, usable: !m.users.is_suspended && m.users.withdrawn_at === null })),
  })))

  const closing = organizations.filter((o) => o.members.length === 0).map((o) => o.id)
  const own = `and(owner_user_id.eq.${appUserId},subject_type.eq.PERSON)`
  const mineOnly = closing.length > 0 ? `${own},subject_organization_id.in.(${closing.join(',')})` : own
  const [open, every] = await Promise.all([
    supabaseAdmin.from('cases').select('id', { count: 'exact', head: true }).or(mineOnly).in('status', ['OPEN', 'MATCHED']),
    supabaseAdmin.from('cases').select('id', { count: 'exact', head: true }).or(mineOnly),
  ])
  if (open.error ?? every.error) throw open.error ?? every.error
  return { openCases: open.count ?? 0, consultations: every.count ?? 0, organizations, eraseAll }
}

// 退会したあとに知らせる相手: 次の管理の人と、申し出を選べる人がいなくなった代理の相談(運営)
type WithdrawFollowUp = { newOwners: { membershipIds: string[]; userIds: string[] }; orphanedCases: OpsCaseRef[] }
export type WithdrawStart = ({ ok: true } & WithdrawFollowUp) | { ok: false; code: 'LAST_OWNER' | 'FAILED' | 'SERVER'; detail?: string }

// erasure は、呼ぶ側が src/lib/domain/withdraw.ts の withdrawErasure で決めて渡す
export async function startWithdraw(appUserId: string, successors: Successors, erasure: WithdrawErasure): Promise<WithdrawStart> {
  const { data, error } = await retryDeadlock(() => supabaseAdmin.rpc('withdraw_person', { p_user_id: appUserId, p_successors: successors, p_erase_contents: erasure.contents, p_erase_records: erasure.records }))
  if (error) {
    console.error('[withdraw] rpc:', error.code, error.message)
    return { ok: false, code: 'SERVER' }
  }
  const result = data as { ok?: boolean; error?: string; new_owner_user_ids?: string[]; orphaned_cases?: OpsCaseRef[] }
  if (result.error === 'LAST_OWNER') return { ok: false, code: 'LAST_OWNER' }
  if (!result.ok) return { ok: false, code: 'FAILED', detail: result.error }
  return { ok: true, newOwners: { membershipIds: Object.values(successors), userIds: result.new_owner_user_ids ?? [] }, orphanedCases: result.orphaned_cases ?? [] }
}

// 記録を残し、メールを Auth から消す(users の行は伏せた形で残る。相談の相手の画面で「退会した人」と出る)
export async function finishWithdraw(appUserId: string, authUserId: string, metadata: Record<string, unknown>, followUp: WithdrawFollowUp): Promise<void> {
  const { error } = await supabaseAdmin.from('audit_logs').insert({
    actor_user_id: appUserId,
    action: 'person.withdraw',
    target_table: 'users',
    target_id: appUserId,
    metadata,
  })
  if (error) console.error('[withdraw] audit:', error.code)
  await deleteAuthAccount(appUserId, authUserId)
  after(async () => {
    const results = await Promise.allSettled([
      removePendingFiles(),
      tellNewOwners(followUp.newOwners),
      escalateLeftCases(appUserId),
      followUp.orphanedCases.length > 0 ? notifyOps({ kind: 'PROXY_ORG_CLOSED', cases: followUp.orphanedCases }) : undefined,
    ])
    for (const r of results) if (r.status === 'rejected') console.error('[withdraw] follow-up:', r.reason)
  })
}

// 支えるのをやめて申し出がなくなった相談を、申し出がない相談として知らせ直す
async function escalateLeftCases(appUserId: string): Promise<void> {
  const { data, error } = await supabaseAdmin.from('offers').select('case_id').eq('status', 'WITHDRAWN').eq('withdrawn_by_user_id', appUserId).order('withdrawn_at', { ascending: false }).limit(200)
  if (error) throw error
  await escalateUnmatchedCases([...new Set((data ?? []).map((o) => o.case_id as string))])
}

// 次の管理の人に知らせる。membershipIds は画面から届いた値なので、DB が実際に引き継いだ人(userIds)のものだけに絞る
// (絞らないと、関係のない団体の管理の人に「管理者になりました」と送らせることができる)
async function tellNewOwners({ membershipIds, userIds }: WithdrawFollowUp['newOwners']): Promise<void> {
  if (membershipIds.length === 0 || userIds.length === 0) return
  const { data, error } = await supabaseAdmin.from('organization_memberships').select('user_id, organizations!inner(id, name)').in('id', membershipIds).in('user_id', userIds).eq('role', 'OWNER').eq('status', 'ACTIVE')
  if (error) throw error
  for (const m of data ?? []) await notifyNewOwner(m.user_id as string, m.organizations as unknown as { id: string; name: string })
}

// Auth のアカウントを消し、消せたら印を付ける。もう無いとき(前の回で消えたが印を付けられなかった)は、消せたとみなす
async function deleteAuthAccount(appUserId: string, authUserId: string): Promise<boolean> {
  const { error } = await supabaseAdmin.auth.admin.deleteUser(authUserId)
  if (error && error.status !== 404 && error.code !== 'user_not_found') {
    console.error('[withdraw] auth delete:', error.code, error.status)
    return false
  }
  const { error: markError } = await supabaseAdmin.from('users').update({ auth_deleted_at: new Date().toISOString() }).eq('id', appUserId)
  if (markError) console.error('[withdraw] auth mark:', markError.code)
  return !markError
}

// 退会で消すと決まった Storage のファイル(閉じた団体の写真・v1 の災害の相談の写真)を消し、消せたものを控えから外す
async function removePendingFiles(): Promise<number> {
  const { data, error } = await supabaseAdmin.from('pending_file_deletions').select('bucket, path').order('created_at', { ascending: true }).limit(100)
  if (error) throw error
  let removed = 0
  for (const bucket of new Set((data ?? []).map((f) => f.bucket as string))) {
    const paths = (data ?? []).filter((f) => f.bucket === bucket).map((f) => f.path as string)
    const { error: removeError } = await supabaseAdmin.storage.from(bucket).remove(paths)
    if (removeError) {
      console.error('[withdraw] file delete:', bucket, removeError.message)
      continue
    }
    const { error: doneError } = await supabaseAdmin.from('pending_file_deletions').delete().eq('bucket', bucket).in('path', paths)
    if (doneError) throw doneError
    removed += paths.length
  }
  return removed
}

// 毎日の処理: 退会のときに消せなかった Auth のアカウントとファイルを消し直す。1 回に 100 件まで
export async function retryWithdrawalLeftovers(): Promise<{ accounts: number; files: number }> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('id, auth_user_id')
    .not('withdrawn_at', 'is', null)
    .is('auth_deleted_at', null)
    .order('withdrawn_at', { ascending: true })
    .limit(100)
  if (error) throw error
  const deleted = await mapInBatches(data ?? [], 5, (u) => deleteAuthAccount(u.id as string, u.auth_user_id as string))
  return { accounts: deleted.filter(Boolean).length, files: await removePendingFiles() }
}
