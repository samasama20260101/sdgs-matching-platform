// 支援団体に声をかける(#212)。相手の団体のホームに欄が出て、メールをオンにしているメンバーと団体の連絡先のメールには番号だけを知らせる
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { nudge, requireCoordinator } from '@/lib/server/coordinator'
import { notifyNudgedWithContact } from '@/lib/server/organizationContact'
import { allowedByRateLimit } from '@/lib/server/rateLimit'

const NUDGE_MESSAGE_MAX = 300
// 1 つの団体が 1 日に声をかけられる数(まちがいや乗っ取りで、支援団体に大量に届くのを止める)
const NUDGE_PER_DAY = { bucket: 'coordinator-nudge', windowSeconds: 24 * 60 * 60, max: 60 }

const schema = z.object({
  face: z.string(),
  organizationId: z.string().uuid(),
  message: z.string().max(NUDGE_MESSAGE_MAX).transform((v) => v.trim() || null).nullable(),
})

const STATUS = { NOT_FOUND: 404, NOT_OPEN: 409, HAS_OFFER: 409, TOO_EARLY: 409, NOT_LISTED: 400, SELF: 400, ALREADY: 409 } as const

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const ctx = await requireCoordinator(request, body.data.face)
  if ('response' in ctx) return ctx.response
  if (!(await allowedByRateLimit(NUDGE_PER_DAY, ctx.organizationId))) return NextResponse.json({ error: '続けて送りすぎました', code: 'RATE_LIMIT' }, { status: 429 })
  try {
    const result = await nudge(ctx, id, body.data.organizationId, body.data.message)
    if (!result.ok) return NextResponse.json({ error: '声をかけられません', code: result.code }, { status: STATUS[result.code] })
    await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.nudge', target_table: 'cases', target_id: id, metadata: { target_organization_id: body.data.organizationId } })
    after(() => notifyNudgedWithContact(result.memberIds, { caseId: id, displayId: result.displayId, coordinatorName: ctx.rf.label, organizationId: body.data.organizationId }).catch((e) => console.error('[api/support/coordinator/nudge] notify', e)))
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[api/support/coordinator/nudge]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
