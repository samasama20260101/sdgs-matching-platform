// 運営｜手伝いの募集の一覧(#242)。新しい順に 50 件ずつ。返すのは募集の中身と、状態ごとの人数だけ。
// 応募した人の名前・写しと、やりとりの有無は返さない(プライバシーポリシー 第10条・第11条1項)
import { NextResponse } from 'next/server'
import { takenPlaces, waitingCount } from '@/lib/domain/recruitment'
import { newestRecruitments, recruitmentCounts, recruitmentItems, requireRecruitmentAdmin, serverError } from '@/lib/server/recruitments'

const PAGE = 50

export async function GET(request: Request) {
  const auth = await requireRecruitmentAdmin(request)
  if ('response' in auth) return auth.response
  const offset = Math.min(Math.max(0, Number.parseInt(new URL(request.url).searchParams.get('offset') ?? '0', 10) || 0), 100_000)
  try {
    const rows = await newestRecruitments(offset, PAGE)
    const counts = await recruitmentCounts(rows.map((r) => r.id))
    const items = await recruitmentItems(rows, counts)
    return NextResponse.json({
      recruitments: items.map(({ issueAreas: _issueAreas, ...r }) => ({ ...r, taken: takenPlaces(counts.get(r.id) ?? {}), waiting: waitingCount(counts.get(r.id) ?? {}) })),
      nextOffset: rows.length === PAGE ? offset + PAGE : null,
    })
  } catch (e) {
    return serverError('admin list', e)
  }
}
