// 引き継ぎコードを出し直す(代理で登録した相談を、本人がまだ引き継いでいないあいだ)。紙をなくした・期限が切れたとき。
// 出し直せるのは、その相談を決められる人(登録した担当者)だけ。契約が終わった団体も、相談が終わるまでは出し直せる(visibility.ts の proxyCaseAccess)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { reissueHandoverCode } from '@/lib/server/handover'
import { submissionKeyOf } from '@/lib/server/submission'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const access = await resolveCaseAccess(auth, id)
    if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
    if (access?.role !== 'CONSULTEE' || !access.viaProxy) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!access.canDecide) return NextResponse.json({ error: '担当の人だけが発行できます', code: 'NOT_ASSIGNEE' }, { status: 403 })
    if (access.caseRow.status !== 'OPEN' && access.caseRow.status !== 'MATCHED') return NextResponse.json({ error: 'この相談は終わっています', code: 'CLOSED' }, { status: 409 })
    const issued = await reissueHandoverCode(id, auth.appUser.id, await submissionKeyOf(request, 'handover', auth.appUser.id, id), 'ORGANIZATION')
    if (issued === 'TEAM_ISSUED') return NextResponse.json({ error: '運営が発行したコードがまだ使えるため、再発行できません', code: 'TEAM_ISSUED' }, { status: 409 })
    if (issued === 'USED') return NextResponse.json({ error: '本人がもう引き継いでいます', code: 'USED' }, { status: 409 })
    if (issued === 'LIMITED') return NextResponse.json({ error: '少し時間をおいてください', code: 'RATE_LIMIT' }, { status: 429 })
    // コードそのものは、記録にもログにも残さない
    const { error } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: access.caseRow.proxy_organization_id, action: 'case.handover_reissue', target_table: 'cases', target_id: id, metadata: {} })
    if (error) console.error('[api/cases/handover-code] audit:', error.code)
    return NextResponse.json(issued)
  } catch (e) {
    console.error('[api/cases/handover-code]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
