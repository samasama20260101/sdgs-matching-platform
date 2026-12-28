// 支える｜手伝いの募集の応募に返事をする(#242)。団体の今のメンバー全員ができる(支え手向け利用規約 第3条3項)。
// CONFIRM = 参加を決める / DECLINE = 見送る(取り消せない) / CANCEL = 決めた参加を取り消す
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { tellDecided } from '@/lib/server/recruitmentNotices'
import { callRecruitmentRpc, loadRecruitment, refuse, requireRecruiter, serverError } from '@/lib/server/recruitments'

const schema = z.object({ action: z.enum(['CONFIRM', 'DECLINE', 'CANCEL']) })

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; rid: string; aid: string }> }) {
  const { id, rid, aid } = await params
  const auth = await requireRecruiter(request, id)
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return refuse('INVALID')
  if (!isUuid(aid)) return refuse('NOT_FOUND')
  try {
    const row = await loadRecruitment(rid)
    if (!row || row.organization_id !== auth.organizationId) return refuse('NOT_FOUND')
    const { data: application, error } = await supabaseAdmin.from('recruitment_applications').select('user_id').eq('id', aid).eq('recruitment_id', row.id).maybeSingle()
    if (error) throw error
    if (!application) return refuse('NOT_FOUND')
    const decided = callRecruitmentRpc<{ status: string }>('decide_application', { p_application_id: aid, p_organization_id: auth.organizationId, p_actor_user_id: auth.userId, p_action: body.data.action })
    after(decided.then((r) => ('data' in r ? tellDecided(application.user_id as string) : undefined)).catch((e: unknown) => console.error('[recruitments] notify', e)))
    const result = await decided
    return 'response' in result ? result.response : NextResponse.json({ status: result.data.status })
  } catch (e) {
    return serverError('decide', e)
  }
}
