// 支える｜支援団体の手伝いの募集(#242)。GET: 自分の団体が出した募集(メンバー全員) / POST: 募集を出す(管理者だけ。Idempotency-Key で二重に出さない)
import { NextResponse } from 'next/server'
import { todayInTokyo } from '@/lib/domain/age'
import { canSettle, parseRecruitment, takenPlaces, waitingCount } from '@/lib/domain/recruitment'
import { allowedByRateLimit } from '@/lib/server/rateLimit'
import { organizationRecruitments, recruitmentCounts, recruitmentItems, recruitmentRow, refuse, requireRecruiter, serverError } from '@/lib/server/recruitments'
import { findSubmitted, insertOnce, submissionKeyOf } from '@/lib/server/submission'

type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Context) {
  const { id } = await params
  const auth = await requireRecruiter(request, id)
  if ('response' in auth) return auth.response
  try {
    const rows = await organizationRecruitments(auth.organizationId)
    const counts = await recruitmentCounts(rows.map((r) => r.id))
    const items = await recruitmentItems(rows, counts)
    const today = todayInTokyo()
    // 90 日の片付けが済んだ募集は、もう確定できない
    const settleable = new Set(rows.filter((r) => r.erased_at === null && canSettle({ dateKind: r.date_kind, heldOn: r.held_on }, today)).map((r) => r.id))
    return NextResponse.json({
      canManage: auth.owner,
      recruitments: items.map(({ id: rid, title, dateKind, heldOn, startsAt, endsAt, applyBy, capacity, phase }) => ({
        id: rid, title, dateKind, heldOn, startsAt, endsAt, applyBy, capacity, phase, taken: takenPlaces(counts.get(rid) ?? {}), waiting: waitingCount(counts.get(rid) ?? {}),
        // 来てくれた・来なかったを、まだ確定していない人数
        unsettled: settleable.has(rid) ? counts.get(rid)?.CONFIRMED ?? 0 : 0,
      })),
    })
  } catch (e) {
    return serverError('organization list', e)
  }
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params
  const auth = await requireRecruiter(request, id, true)
  if ('response' in auth) return auth.response
  const parsed = parseRecruitment(await request.json().catch(() => null), todayInTokyo())
  if (!parsed.ok) return refuse('INVALID', { fields: parsed.fields })
  try {
    const row = recruitmentRow(parsed.value)
    const key = await submissionKeyOf(request, 'recruitment', auth.userId, [auth.organizationId, row])
    const before = await findSubmitted('recruitments', key)
    if (before) return NextResponse.json({ id: before.id })
    if (!(await allowedByRateLimit({ bucket: 'recruit-post', windowSeconds: 24 * 60 * 60, max: 10 }, auth.organizationId, true))) return refuse('RATE_LIMIT')
    const saved = await insertOnce('recruitments', { ...row, organization_id: auth.organizationId, created_by_user_id: auth.userId }, key, async () => undefined)
    return NextResponse.json({ id: saved.id })
  } catch (e) {
    // 確かめたあとに団体が止まった(DB の refuse_unlisted_recruitment)
    if ((e as { message?: string }).message?.includes('NOT_LISTED')) return refuse('NOT_LISTED')
    return serverError('create', e)
  }
}
