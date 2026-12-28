// 支える｜支援団体の手伝いの募集 1 件(#242)。GET: 中身と応募した人(メンバー全員)。
// PATCH(管理者だけ): { action: CLOSE・REOPEN・CANCEL } か { recruitment: 中身 }(編集。応募した人がいれば、人数と締め切りだけ)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { canSettle, parseRecruitment } from '@/lib/domain/recruitment'
import { sendRecruitmentNoticesSoon } from '@/lib/server/recruitmentNotices'
import { applicantsFor, callRecruitmentRpc, loadRecruitment, recruitmentCounts, recruitmentItems, recruitmentRow, refuse, requireRecruiter, serverError } from '@/lib/server/recruitments'

const schema = z.union([z.object({ action: z.enum(['CLOSE', 'REOPEN', 'CANCEL']) }), z.object({ recruitment: z.record(z.string(), z.unknown()) })])
type Context = { params: Promise<{ id: string; rid: string }> }

export async function GET(request: Request, { params }: Context) {
  const { id, rid } = await params
  const auth = await requireRecruiter(request, id)
  if ('response' in auth) return auth.response
  try {
    const row = await loadRecruitment(rid)
    if (!row || row.organization_id !== auth.organizationId) return refuse('NOT_FOUND')
    const [[{ issueAreas: _issueAreas, ...recruitment }], applicants] = await Promise.all([recruitmentCounts([row.id]).then((counts) => recruitmentItems([row], counts)), row.erased_at ? [] : applicantsFor(row.id)])
    return NextResponse.json({
      canManage: auth.owner, closedByHand: row.status === 'CLOSED', recruitment, applicants,
      // 来てくれた・来なかったを確定できる日になったか
      canSettle: canSettle({ dateKind: row.date_kind, heldOn: row.held_on }, todayInTokyo()),
      // 90 日の片付けが済み、応募した人の情報がない
      erased: row.erased_at !== null,
    })
  } catch (e) {
    return serverError('organization detail', e)
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const { id, rid } = await params
  const auth = await requireRecruiter(request, id, true)
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return refuse('INVALID')
  try {
    const row = await loadRecruitment(rid)
    if (!row || row.organization_id !== auth.organizationId) return refuse('NOT_FOUND')
    const action = 'action' in body.data ? body.data.action : 'EDIT'
    if (action === 'CANCEL') {
      const cancelled = callRecruitmentRpc<{ cancelled: string[] }>('cancel_recruitments', { p_recruitment_ids: [row.id], p_by: 'ORGANIZATION' })
      after(cancelled.then(sendRecruitmentNoticesSoon).catch(() => undefined))
      const result = await cancelled
      if ('response' in result) return result.response
      if (result.data.cancelled.length === 0) return refuse('FINISHED')
    } else {
      const edited = 'recruitment' in body.data ? parseRecruitment(body.data.recruitment, todayInTokyo(), { applyBy: row.apply_by }) : null
      if (edited && !edited.ok) return refuse('INVALID', { fields: edited.fields })
      const result = await callRecruitmentRpc('change_recruitment', {
        p_recruitment_id: row.id, p_organization_id: auth.organizationId, p_change: edited ? recruitmentRow(edited.value) : { status: action === 'CLOSE' ? 'CLOSED' : 'OPEN' },
      })
      if ('response' in result) return result.response
    }
    await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.userId, organization_id: auth.organizationId, action: 'recruitment.change', target_table: 'recruitments', target_id: row.id, metadata: { change: action } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError('change', e)
  }
}
