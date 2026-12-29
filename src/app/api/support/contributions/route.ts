// わたしの社会貢献(盤 30)。関わった解決した相談の数(m)と指標ごとの数、ありがとうと、手伝いに参加した回数(#242)は別に数える(11/12。人口を掛けるスコアはやめた)。
// lights は、解決に関わった相談 1 件ずつ(古い順、全件)。相談の番号は返さず、伏せる中身は lights.ts で落とす。unseen は、まだ画面で見せていない分。
// 件数・指標ごとの数は lights から作り、一覧と食い違わないようにする。certificate は証明に載せる中身(contributionRecord.ts)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { allPages, inChunks, loadContributions, loadContributionsSeen, loadRecordCases } from '@/lib/server/contributions'
import { ownRecordBlocked } from '@/lib/server/supportAuth'
import { certificateRecord } from '@/lib/domain/contributionRecord'
import { buildLights, countByIndicator, type LightBadge } from '@/lib/domain/lights'
import { helpedRows, summarizeContributions, countThanksWords } from '@/lib/domain/score'

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  try {
    const blocked = await ownRecordBlocked(auth)
    if (blocked) return blocked
    const rows = await loadContributions(auth.appUser.id)
    const thankedCases = [...new Set(rows.flatMap((r) => (r.kind === 'THANKS' && r.case_id ? [r.case_id] : [])))]
    const orgIds = [...new Set(rows.flatMap((r) => (r.organization_id ? [r.organization_id] : [])))]
    const [cases, badgePages, organizations, seen] = await Promise.all([
      loadRecordCases(rows),
      Promise.all(inChunks(thankedCases).map((ids) => allPages<LightBadge>((from, to) => supabaseAdmin
        .from('supporter_badges').select('case_id, supporter_user_id, supporter_organization_id, badge_key').in('case_id', ids).order('id', { ascending: true }).range(from, to)))),
      Promise.all(inChunks(orgIds).map(async (ids) => {
        const { data, error } = await supabaseAdmin.from('organizations').select('id, name').in('id', ids)
        if (error) throw error
        return data ?? []
      })),
      loadContributionsSeen(auth.appUser.id),
    ])
    const badges = badgePages.flat()
    const orgName = new Map(organizations.flat().map((o) => [o.id as string, o.name as string]))
    const { lights, unseen } = buildLights(rows, cases.shown, badges, auth.appUser.id, seen)
    return NextResponse.json({
      lights,
      unseen,
      thanksWords: countThanksWords(rows, badges, auth.appUser.id),
      summary: { ...summarizeContributions(rows, new Date()), byIndicator: countByIndicator(lights) },
      // 手伝いに参加した回数。解決した相談の数には足さない
      helped: helpedRows(rows).length,
      certificate: certificateRecord(rows, cases.open, orgName),
    })
  } catch (e) {
    console.error('[api/support/contributions]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
