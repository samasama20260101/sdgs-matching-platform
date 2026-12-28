// 運営｜支援団体の公開ページに載っているメンバーの名前を消す(不適切な名前のとき)。本人はあとから別の名前を載せられる。操作は監査ログに残す(名前は残さない)
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; membershipId: string }> }) {
  const { id, membershipId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id) || !isUuid(membershipId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data, error } = await supabaseAdmin.from('organization_memberships').update({ public_name: null }).eq('id', membershipId).eq('organization_id', id).not('public_name', 'is', null).select('id')
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if ((data ?? []).length > 0) await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: id, action: 'admin.public_name_remove', target_table: 'organization_memberships', target_id: membershipId, metadata: {} })
  return NextResponse.json({ ok: true })
}
