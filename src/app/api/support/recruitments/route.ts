// 支える｜手伝いの募集を探す(#242)。個人の支え手だけ。募集中の物を、日にちが近い順に 20 件ずつ。応募した人のことは、参加が決まった人数だけを返す
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { matchesSkills } from '@/lib/domain/recruitment'
import { loadRecruitments, recruitmentCounts, recruitmentItems, requirePerson, serverError } from '@/lib/server/recruitments'

const PAGE = 20

export async function GET(request: Request) {
  const auth = await requirePerson(request)
  if ('response' in auth) return auth.response
  const params = new URL(request.url).searchParams
  const offset = Math.min(Math.max(0, Number.parseInt(params.get('offset') ?? '0', 10) || 0), 100_000)
  // 活動地域だけ: 支え手の登録の都道府県。登録していない人には、何も出ない
  const region = params.get('local') === '1' ? auth.rf.regionCodes[0] ?? '' : null
  try {
    const { data, error } = await supabaseAdmin.rpc('find_open_recruitments', { p_region_code: region, p_offset: offset, p_limit: PAGE })
    if (error) throw error
    const { total, ids } = data as { total: number; ids: string[] }
    const items = await recruitmentItems(await loadRecruitments(ids), await recruitmentCounts(ids))
    return NextResponse.json({
      total,
      nextOffset: offset + ids.length < total && ids.length > 0 ? offset + ids.length : null,
      items: items.map(({ issueAreas, ...r }) => ({ ...r, match: matchesSkills(auth.rf.areas, issueAreas) })),
    })
  } catch (e) {
    return serverError('list', e)
  }
}
