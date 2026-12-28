// 指標を世界の中で見る(11/12 定例。引き続き考えることの 3。数の意味は src/lib/domain/score.ts の冒頭)。
//   resolved = 明日もsamasama で、その指標が確定した解決済みの相談の数(同じ相談は1回だけ)。mine はあなたが関わった数
//   facing   = 国連の公表値から作った、いま困っている人の数(まだない指標は null)
//   possible = 起こりうる最大(世界の人口)
// 相談の中身・だれが解決したかは返さない(数だけ)。resolved は、5 件に満たない数を伏せて null で返す(プライバシーポリシー 第11条2項。コーディネーターの集計と同じ)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { allPages, inChunks, loadContributions, loadOpenCaseIds } from '@/lib/server/contributions'
import { requireMfaForSensitive } from '@/lib/server/mfaPolicy'
import { ownRecordBlocked } from '@/lib/server/supportAuth'
import { hideIndicators } from '@/lib/domain/contributionRecord'
import { safeCount } from '@/lib/domain/coordinatorStats'
import { summarizeContributions, resolvedForIndicator } from '@/lib/domain/score'
import { WORLD_COUNTS, WORLD_POPULATION } from '@/lib/constants/worldCounts.generated'

const CODE = /^\d{1,2}\.[0-9a-z]{1,2}\.\d{1,2}$/

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!CODE.test(code)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  try {
    const blocked = await ownRecordBlocked(auth)
    if (blocked) return blocked
    const links = await allPages<{ case_id: string }>((from, to) => supabaseAdmin.from('case_indicators').select('case_id').eq('indicator_code', code).eq('status', 'CONFIRMED').order('id', { ascending: true }).range(from, to))
    const resolved = await Promise.all(inChunks([...new Set(links.map((l) => l.case_id))]).map(async (ids) => {
      const { data, error } = await supabaseAdmin.from('cases').select('id, resolved_at').in('id', ids).eq('status', 'RESOLVED')
      if (error) throw error
      return (data ?? []).map((c) => ({ case_id: c.id as string, resolved_at: (c.resolved_at as string | null) ?? null }))
    }))
    const rows = await loadContributions(auth.appUser.id)
    // 2段階認証がまだの人には、伏せる相談の指標を、自分の数にも入れない(わたしの社会貢献と同じ)
    const mine = auth.aal === 'aal2' || !requireMfaForSensitive() ? rows : hideIndicators(rows, await loadOpenCaseIds(rows))
    const now = new Date()
    const { count, growth } = resolvedForIndicator(resolved.flat(), now)
    return NextResponse.json({
      code,
      resolved: { count: safeCount(count), growth: { month: safeCount(growth.month), year: safeCount(growth.year) } },
      mine: summarizeContributions(mine, now).byIndicator[code] ?? 0,
      facing: WORLD_COUNTS[code] ?? null,
      possible: WORLD_POPULATION,
    })
  } catch (e) {
    console.error('[api/support/indicators]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
