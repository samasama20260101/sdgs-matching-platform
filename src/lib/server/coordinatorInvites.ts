import 'server-only'

// 支援団体の招待リンク(#212)。リンクから申し込んだ団体も、通常の支援団体の申し込みと面談を通る。
// リンクを開いた人に見せるのは、招いたコーディネーターの団体の名前だけ
import { randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'

export const INVITE_DAYS = 30
const TOKEN = /^[A-Za-z0-9_-]{22,64}$/

// 期限まで 7 日より長く残っているリンクがあれば、それを使い回す(開くたびに増やさない)
export async function inviteFor(organizationId: string, userId: string): Promise<{ token: string; expiresAt: string }> {
  const { data, error } = await supabaseAdmin.from('coordinator_invites').select('token, expires_at').eq('organization_id', organizationId)
    .gt('expires_at', new Date(Date.now() + 7 * 86_400_000).toISOString()).order('expires_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  if (data) return { token: data.token as string, expiresAt: data.expires_at as string }
  const token = randomBytes(24).toString('base64url')
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString()
  const { error: iError } = await supabaseAdmin.from('coordinator_invites').insert({ organization_id: organizationId, token, expires_at: expiresAt, created_by_user_id: userId })
  if (iError) throw iError
  return { token, expiresAt }
}

export async function findInvite(token: string): Promise<{ id: string; organizationId: string; organizationName: string } | null> {
  if (!TOKEN.test(token)) return null
  const { data, error } = await supabaseAdmin.from('coordinator_invites').select('id, organization_id').eq('token', token).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (error) throw error
  if (!data) return null
  const { data: org, error: oError } = await supabaseAdmin.from('organizations').select('name, status, vetting_status').eq('id', data.organization_id).maybeSingle()
  if (oError) throw oError
  if (!org || org.status !== 'ACTIVE' || org.vetting_status === 'SUSPENDED') return null
  return { id: data.id as string, organizationId: data.organization_id as string, organizationName: org.name as string }
}

// 申し込んだ団体を招待に結ぶ。期限切れ・自分の団体の招待は結ばないが、申し込みは止めない
export async function recordInviteUse(token: string, organizationId: string): Promise<void> {
  const invite = await findInvite(token)
  if (!invite || invite.organizationId === organizationId) return
  const { error } = await supabaseAdmin.from('coordinator_invite_uses').upsert({ organization_id: organizationId, invite_id: invite.id }, { onConflict: 'organization_id', ignoreDuplicates: true })
  if (error) throw error
}

// state: 承認済み / 申し込み・面談の調整中。見送り・停止は、招待した団体に知らせることではないので null(札を出さない)
export type InvitedOrg = { name: string; state: 'APPROVED' | 'PENDING' | null; at: string }

// 招待から申し込んだ団体(新しい順)。面談が済むと APPROVED になり、声をかけられる
export async function invitedOrgs(organizationId: string): Promise<InvitedOrg[]> {
  const { data: invites, error } = await supabaseAdmin.from('coordinator_invites').select('id').eq('organization_id', organizationId)
  if (error) throw error
  if (!invites || invites.length === 0) return []
  const { data: uses, error: uError } = await supabaseAdmin.from('coordinator_invite_uses').select('organization_id, created_at').in('invite_id', invites.map((i) => i.id as string)).order('created_at', { ascending: false }).limit(50)
  if (uError) throw uError
  if (!uses || uses.length === 0) return []
  const { data: orgs, error: oError } = await supabaseAdmin.from('organizations').select('id, name, vetting_status').eq('status', 'ACTIVE').in('id', uses.map((u) => u.organization_id as string))
  if (oError) throw oError
  return uses.flatMap((u) => {
    const o = (orgs ?? []).find((x) => x.id === u.organization_id)
    return o ? [{ name: o.name as string, state: o.vetting_status === 'APPROVED' ? 'APPROVED' as const : o.vetting_status === 'APPLIED' || o.vetting_status === 'INTERVIEW' ? 'PENDING' as const : null, at: u.created_at as string }] : []
  })
}
