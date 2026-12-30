// 支える｜自分が応募した手伝いの募集(#242)。新しい順。支え手の登録が止まっている人も、規約に同意し直していない人も、自分の応募は見られる
import { NextResponse } from 'next/server'
import { applicationView } from '@/lib/domain/recruitment'
import { todayInTokyo } from '@/lib/domain/age'
import { loadRecruitments, myApplications, recruitmentItems, requireApplicant, revokedHelp, serverError } from '@/lib/server/recruitments'

export async function GET(request: Request) {
  const auth = await requireApplicant(request)
  if ('response' in auth) return auth.response
  try {
    const mine = await myApplications(auth.userId)
    const revoked = await revokedHelp(mine)
    const rows = await loadRecruitments([...new Set(mine.map((a) => a.recruitment_id))])
    const [items, today] = [await recruitmentItems(rows, new Map()), todayInTokyo()]
    return NextResponse.json({
      applications: mine.flatMap((a) => {
        const [row, item] = [rows.find((r) => r.id === a.recruitment_id), items.find((r) => r.id === a.recruitment_id)]
        if (!row || !item) return []
        const view = applicationView({ status: a.status, cancelledBy: a.cancelled_by }, { status: row.status, heldOn: row.held_on }, today, revoked.has(a.id))
        return [{ id: a.id, view, title: item.title, organizationName: item.organizationName, dateKind: item.dateKind, heldOn: item.heldOn, startsAt: item.startsAt, endsAt: item.endsAt }]
      }),
    })
  } catch (e) {
    return serverError('my applications', e)
  }
}
