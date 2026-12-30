import 'server-only'

// チームを作る(POST)・変える(PATCH)の共通の受け口(#212)。中間支援団体の、管理の役割の人だけ
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireCoordinator } from './coordinator'
import { assignmentSchema, checkAssignment } from './coordinatorInput'
import { saveTeam } from './coordinatorSettings'

const schema = z.object({
  face: z.string(),
  // 団体全体の担当を変えるときは null
  name: z.string().transform((v) => v.normalize('NFKC').trim()).pipe(z.string().min(1).max(40)).nullable(),
  assignment: assignmentSchema,
  membershipIds: z.array(z.string().uuid()).max(500),
})

const STATUS = { NOT_FOUND: 404, NAME_TAKEN: 409, TOO_MANY: 409 } as const

export async function handleTeamSave(request: Request, teamId: string | null): Promise<NextResponse> {
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const ctx = await requireCoordinator(request, body.data.face, { owner: true })
  if ('response' in ctx) return ctx.response
  // 市区町村の担当は自分の市区町村で決まるので、チームに分けない
  if (ctx.orgType !== 'INTERMEDIARY') return NextResponse.json({ error: 'チームに分けられるのは中間支援団体です', code: 'NOT_INTERMEDIARY' }, { status: 403 })
  try {
    const checked = await checkAssignment(ctx.orgType, body.data.assignment)
    if (!checked.ok) return NextResponse.json({ error: '担当を確かめてください', code: checked.code }, { status: 400 })
    const result = await saveTeam(ctx.organizationId, teamId, { name: body.data.name, assignment: checked.value, membershipIds: body.data.membershipIds })
    if (result !== 'OK') return NextResponse.json({ error: '保存できませんでした', code: result }, { status: STATUS[result] })
    await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: teamId ? 'coordinator.team_update' : 'coordinator.team_create', target_table: 'coordinator_teams', target_id: teamId, metadata: { members: body.data.membershipIds.length } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[api/support/coordinator/teams]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
