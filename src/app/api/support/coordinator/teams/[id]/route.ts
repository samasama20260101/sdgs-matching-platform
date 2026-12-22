// チーム(と団体全体)の担当を変える(PATCH)・チームをなくす(DELETE)。団体全体の行は消せない(#212)
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireCoordinator } from '@/lib/server/coordinator'
import { handleTeamSave } from '@/lib/server/coordinatorTeamRoute'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return handleTeamSave(request, id)
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const ctx = await requireCoordinator(request, new URL(request.url).searchParams.get('face'), { owner: true })
  if ('response' in ctx) return ctx.response
  const { data, error } = await supabaseAdmin.from('coordinator_teams').delete().eq('id', id).eq('organization_id', ctx.organizationId).not('name', 'is', null).select('id')
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if ((data ?? []).length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.team_delete', target_table: 'coordinator_teams', target_id: id })
  return NextResponse.json({ ok: true })
}
