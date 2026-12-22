// 運営｜未登録の団体に連絡したことを記録する(#212)
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'

export async function PATCH(request: Request, { params }: { params: Promise<{ recruitId: string }> }) {
  const { recruitId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(recruitId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data, error } = await supabaseAdmin.from('coordinator_recruits').update({ status: 'CONTACTED', handled_at: new Date().toISOString(), handled_by_user_id: auth.appUser.id }).eq('id', recruitId).eq('status', 'REQUESTED').select('id').maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, action: 'admin.coordinator_recruit', target_table: 'coordinator_recruits', target_id: recruitId })
  return NextResponse.json({ ok: true })
}
