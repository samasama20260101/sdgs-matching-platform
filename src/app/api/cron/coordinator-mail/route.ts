// 朝のメール(JST 8:00、#212)。担当の相談に、申し出のないものが新しく加わった日だけ、件数を知らせる。
// 「新しく加わった」= 前の日の朝のメールのあとに、24 時間申し出がないと分かった相談(JST 2:00 の自動処理が escalated_at を付ける)。
// 機微・18歳未満の相談の数え方は、認証アプリの登録を済ませているかで決まる(mfaEnrollment.ts):
//   済ませた人   = 担当の件数に入れる。その相談だけが加わった日にも届く。含まれていることは、メールに書かない
//   まだの人     = 担当の件数に入れず、担当に入るかを書かずに全国の数だけを添える。登録の有無を読めなかった人も同じ
// 担当はメンバーごとに決まる: 入っているチーム(2 つ以上ならそれぞれ)、入っていなければ団体全体
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { assignmentMatch, isAssigned, isContractActive, mailCounts } from '@/lib/domain/coordinator'
import { visibleCases } from '@/lib/domain/visibility'
import { loadTeams, unmatchedCases } from '@/lib/server/coordinator'
import { usersWithAuthenticator } from '@/lib/server/mfaEnrollment'
import { requireMfaForSensitive } from '@/lib/server/mfaPolicy'
import { sendCoordinatorMorning } from '@/lib/server/notifyUser'
import type { MorningSection } from '@/lib/server/noticeEmail'

const DAY_MS = 24 * 60 * 60 * 1000

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const today = todayInTokyo()
    const { data: contracts, error } = await supabaseAdmin.from('coordinator_contracts').select('organization_id, status, starts_on, ends_on').eq('status', 'ACTIVE').lte('starts_on', today).gte('ends_on', today)
    if (error) throw error
    const active = [...new Set((contracts ?? []).filter((c) => isContractActive({ status: c.status as string, startsOn: c.starts_on as string, endsOn: c.ends_on as string }, today)).map((c) => c.organization_id as string))]
    if (active.length === 0) return NextResponse.json({ sent: 0 })
    const [{ data: orgs, error: oError }, { data: members, error: mError }, teams, cases] = await Promise.all([
      supabaseAdmin.from('organizations').select('id, name').in('id', active).eq('status', 'ACTIVE').neq('vetting_status', 'SUSPENDED'),
      supabaseAdmin.from('organization_memberships').select('organization_id, user_id, users!organization_memberships_user_id_fkey(age_years, age_base_date)').in('organization_id', active).eq('status', 'ACTIVE').eq('coordinator_mail_enabled', true),
      loadTeams(active),
      unmatchedCases(),
    ])
    if (oError ?? mError) throw oError ?? mError
    const since = new Date(Date.now() - DAY_MS).toISOString()
    const split = (userId: string, organizationId: string, mfaVerified: boolean) =>
      visibleCases(cases, { kind: 'ORGANIZATION', userId, organizationId, organizationApproved: true, membershipActive: true, mfaVerified }, { requireMfaForSensitive: requireMfaForSensitive() })
    const targets = (members ?? []).flatMap((m) => {
      const organizationId = m.organization_id as string
      const userId = m.user_id as string
      const org = (orgs ?? []).find((o) => o.id === organizationId)
      if (!org) return []
      // 支える側として活動できるのは 18 歳以上(画面と API は requireFace が断る)
      const age = m.users as unknown as { age_years: number | null; age_base_date: string | null } | null
      if (!canSupportAtAge(currentAge(age?.age_years ?? null, age?.age_base_date ?? null, today))) return []
      return [{ userId, organizationId, org }]
    })
    // 登録の有無は 1 人ずつ読むので、受け取る人のうち、伏せる相談があって数が変わる人だけを読む
    const enrolled = await usersWithAuthenticator(targets.filter((t) => split(t.userId, t.organizationId, false).lockedCount > 0).map((t) => t.userId))
    const sections = new Map<string, MorningSection[]>()
    for (const { userId, organizationId, org } of targets) {
      const all = teams.get(organizationId) ?? []
      const own = all.filter((t) => t.name !== null && t.memberIds.includes(userId))
      const { open, lockedCount } = split(userId, organizationId, enrolled.has(userId))
      for (const team of own.length > 0 ? own : all.filter((t) => t.name === null)) {
        const waiting = open.map((c) => ({ fresh: c.escalated_at > since, match: assignmentMatch(c.assignable, team) })).filter((c) => isAssigned(c.match, team))
        const fresh = mailCounts(waiting.filter((c) => c.fresh).map((c) => c.match), team)
        if (fresh.total === 0) continue
        sections.set(userId, [...(sections.get(userId) ?? []), {
          organizationId, label: team.name ?? (org.name as string), breakdown: team.regionCodes.length > 0 && team.issueAreas.length > 0, fresh, waiting: waiting.length, locked: lockedCount,
        }])
      }
    }
    const sent = await sendCoordinatorMorning(sections)
    console.log(`[cron] coordinator-mail targets=${sections.size} sent=${sent}`)
    return NextResponse.json({ sent })
  } catch (e) {
    console.error('[cron] coordinator-mail', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
