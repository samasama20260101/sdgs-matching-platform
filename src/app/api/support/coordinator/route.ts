// コーディネーターの画面「相談」(#212)。?face=org:<id>&team=<id>&scope=mine|region|area|all&offset=<件数>
// 24 時間たっても申し出のない相談を、担当(団体全体・チーム)に合う順に返す。1 頁目には、声をかけた相談のその後も付ける
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/validation'
import { COORDINATOR_SCOPES, type CoordinatorScope } from '@/lib/domain/coordinator'
import { coordinatorList, loadTeams, nudgedCases, requireCoordinator, teamFor } from '@/lib/server/coordinator'

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const ctx = await requireCoordinator(request, params.get('face'))
  if ('response' in ctx) return ctx.response
  try {
    const teams = (await loadTeams([ctx.organizationId])).get(ctx.organizationId) ?? []
    const teamParam = params.get('team')
    const team = teamFor(teams, ctx.userId, teamParam && isUuid(teamParam) ? teamParam : null)
    if (!team) return NextResponse.json({ error: '担当が決まっていません', code: 'NO_ASSIGNMENT' }, { status: 409 })
    const scopeParam = params.get('scope') as CoordinatorScope | null
    const scope = scopeParam && COORDINATOR_SCOPES.includes(scopeParam) ? scopeParam : 'mine'
    const offsetParam = Number(params.get('offset'))
    const offset = Number.isInteger(offsetParam) && offsetParam > 0 ? offsetParam : 0
    const [list, nudged] = await Promise.all([
      coordinatorList(ctx.rf, team, scope, offset),
      offset === 0 ? nudgedCases(ctx.rf, ctx.organizationId) : Promise.resolve([]),
    ])
    return NextResponse.json({
      organizationName: ctx.rf.label,
      orgType: ctx.orgType,
      teams: teams.map((t) => ({ id: t.id, name: t.name })),
      teamId: team.id,
      // 担当の種類(画面の切り替えに「担当の地域」「担当の社会課題」を出すか)
      hasRegion: team.municipalityCode !== null || team.regionCodes.length > 0,
      hasArea: team.issueAreas.length > 0,
      scope,
      ...list,
      nudged,
    })
  } catch (e) {
    console.error('[api/support/coordinator]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
