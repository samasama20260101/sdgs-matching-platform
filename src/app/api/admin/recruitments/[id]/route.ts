// 運営｜手伝いの募集を止める(#242)。根拠は利用規約 第4条6項・第6条・第7条1項。理由は audit_logs にだけ残す。
// 応募した人には、中止の知らせが届く。止めた募集は戻せない
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { STOP_REASON_MAX } from '@/lib/domain/recruitment'
import { sendRecruitmentNoticesSoon } from '@/lib/server/recruitmentNotices'
import { callRecruitmentRpc, loadRecruitment, refuse, requireRecruitmentAdmin, serverError } from '@/lib/server/recruitments'

const schema = z.object({ action: z.literal('STOP'), reason: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(STOP_REASON_MAX)) })

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireRecruitmentAdmin(request)
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return refuse('INVALID')
  try {
    const row = await loadRecruitment(id)
    if (!row) return refuse('NOT_FOUND')
    const result = await callRecruitmentRpc<{ cancelled: string[] }>('cancel_recruitments', { p_recruitment_ids: [row.id], p_by: 'ADMIN' })
    if ('response' in result) return result.response
    if (result.data.cancelled.length === 0) return refuse('FINISHED')
    after(sendRecruitmentNoticesSoon)
    const { error } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.userId, organization_id: row.organization_id, action: 'admin.recruitment_stop', target_table: 'recruitments', target_id: row.id, metadata: { reason: body.data.reason } })
    if (error) console.error('[recruitments] audit', error)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError('stop', e)
  }
}
