// わたしの社会貢献(盤 30)。関わった解決した相談の数(m)と指標ごとの数、ありがとうと、手伝いに参加した回数(#242)は別に数える(11/12。人口を掛けるスコアはやめた)。
// 記録には相談の中身を出さない(指標とその時の所属だけ。団体を抜けても記録は残る)。
// 2段階認証がまだの人には、伏せる相談(機微・18歳未満)の指標の番号を返さない。件数には入れる。certificate は証明に載せる中身(contributionRecord.ts)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { allPages, helpedOrganizations, inChunks, loadContributions, loadOpenCaseIds } from '@/lib/server/contributions'
import { requireMfaForSensitive } from '@/lib/server/mfaPolicy'
import { ownRecordBlocked } from '@/lib/server/supportAuth'
import { certificateRecord, hideIndicators } from '@/lib/domain/contributionRecord'
import { helpedRows, summarizeContributions, countThanksWords } from '@/lib/domain/score'

type Badge = { case_id: string; supporter_user_id: string | null; supporter_organization_id: string | null; badge_key: string }

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  try {
    const blocked = await ownRecordBlocked(auth)
    if (blocked) return blocked
    const rows = await loadContributions(auth.appUser.id)
    const thankedCases = [...new Set(rows.flatMap((r) => (r.kind === 'THANKS' && r.case_id ? [r.case_id] : [])))]
    const helped = new Set(helpedRows(rows))
    const helpedAt = await helpedOrganizations(rows)
    const orgIds = [...new Set([...rows.flatMap((r) => (r.organization_id ? [r.organization_id] : [])), ...helpedAt.values()])]
    const [openCaseIds, badges, organizations] = await Promise.all([
      loadOpenCaseIds(rows),
      Promise.all(inChunks(thankedCases).map((ids) => allPages<Badge>((from, to) => supabaseAdmin
        .from('supporter_badges').select('case_id, supporter_user_id, supporter_organization_id, badge_key').in('case_id', ids).order('id', { ascending: true }).range(from, to)))),
      Promise.all(inChunks(orgIds).map(async (ids) => {
        const { data, error } = await supabaseAdmin.from('organizations').select('id, name').in('id', ids)
        if (error) throw error
        return data ?? []
      })),
    ])
    const orgName = new Map(organizations.flat().map((o) => [o.id as string, o.name as string]))
    const hidden = hideIndicators(rows, openCaseIds)
    const seesAll = auth.aal === 'aal2' || !requireMfaForSensitive()
    return NextResponse.json({
      thanksWords: countThanksWords(rows, badges.flat(), auth.appUser.id),
      summary: summarizeContributions(seesAll ? rows : hidden, new Date()),
      // 手伝いに参加した回数。解決した相談の数には足さない
      helped: helped.size,
      // 2段階認証がまだで、番号を伏せた指標があるか
      indicatorsHidden: !seesAll && rows.some((r, i) => r.indicator_codes.length !== hidden[i].indicator_codes.length),
      // 運営が取り消した手伝いは出さない。手伝いの organization は、所属でなく、募集した団体
      records: rows.filter((r) => (r.kind === 'HELPED' ? helped.has(r) : r.kind !== 'CORRECTION')).slice(0, 100).map((r) => ({
        kind: r.kind,
        at: r.created_at,
        organization: orgName.get((r.kind === 'HELPED' ? helpedAt.get(r.recruitment_application_id ?? '') : r.organization_id) ?? '') ?? null,
        indicatorCount: r.indicator_codes.length,
      })),
      certificate: certificateRecord(rows, openCaseIds, orgName),
    })
  } catch (e) {
    console.error('[api/support/contributions]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
