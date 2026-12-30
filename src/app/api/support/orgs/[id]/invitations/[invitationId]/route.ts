// メンバーへの招待を取り消す(管理の人だけ)。受けられたあと・期限が切れたあとの招待は取り消せない(メンバーになった人は ../../members から外す)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { canInvite, myOrgRole } from '@/lib/server/orgAccess'

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; invitationId: string }> }) {
  const { id, invitationId } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id) || !isUuid(invitationId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const role = await myOrgRole(auth.appUser.id, id)
  if (!role || !canInvite(role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { data, error } = await supabaseAdmin
    .from('organization_invitations')
    .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
    .eq('id', invitationId)
    .eq('organization_id', id)
    .eq('status', 'PENDING')
    .select('id')
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: id, action: 'organization.invite_cancel', target_table: 'organization_invitations', target_id: invitationId, metadata: {} })
  return NextResponse.json({ ok: true })
}
