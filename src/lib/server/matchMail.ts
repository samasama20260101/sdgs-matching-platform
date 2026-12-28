import 'server-only'

// 合う相談を支え手に知らせるメールを送る。JST 8:00 に 1 日 1 回(/api/cron/match-mail)。決まりは src/lib/domain/matchMail.ts。
// 二重に送らないための印は DB(claim_match_notices、migrations/v2_42)。受け取る人を読み終えてから印を付け、付けられた相談だけを数える。
// 印は相談に付くので、送れなかった人の分だけを戻すことはできない。送り直さず、相談はホームと一覧で見てもらう(2 通届くより、1 通届かないほうを選ぶ)。
// 団体の連絡先のメールには送らない(受け取るかを本人が選ぶ知らせで、部署のアドレスは選べないため)
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { consentStatus, type ConsentRow } from '@/lib/domain/consents'
import { countMatches, isMatchable, type MatchCase, type MatchFace } from '@/lib/domain/matchMail'
import { isListedSupporter } from '@/lib/domain/publicSupporter'
import { effectiveServiceAreas, type ServiceAreaRow } from '@/lib/domain/serviceAreas'
import { usersWithAuthenticator } from './mfaEnrollment'
import { requireMfaForSensitive } from './mfaPolicy'
import { notifyMatches, openMailer, type MailTarget } from './notifyUser'
import { allRows, byIds } from './readAll'

type UserRow = MailTarget & { role: string; age_years: number | null; age_base_date: string | null; is_suspended: boolean | null; withdrawn_at: string | null }
type OrgRow = { id: string; status: string; vetting_status: string; application: unknown; prefecture: string | null; issue_areas: string[] | null }
type ProfileRow = { user_id: string; region_code: string | null; skill_areas: string[] | null }

// 受け取る人と、その人の支える側の立場。
// 「メール」とこの知らせの両方がオンで、運営でなく、退会・停止しておらず、18歳以上で、今の規約 3 つに同意している人だけ。
// 立場は、止まっていない個人の支え手と、運営が承認した支援団体。コーディネーターの契約だけの団体は入れない(朝のメールが別にある)
async function matchMailSupporters(): Promise<{ user: MailTarget; faces: MatchFace[] }[]> {
  const optedIn = await allRows<{ user_id: string }>((from, to) => supabaseAdmin.from('notification_prefs').select('user_id').eq('email_enabled', true).eq('match_email_enabled', true).order('user_id').range(from, to))
  const ids = optedIn.map((p) => p.user_id)
  const [users, consents, profiles, memberships] = await Promise.all([
    byIds<UserRow>(ids, (some) => supabaseAdmin.from('users').select('id, auth_user_id, locale, role, age_years, age_base_date, is_suspended, withdrawn_at').in('id', some)),
    byIds<ConsentRow & { user_id: string }>(ids, (some) => supabaseAdmin.from('user_consents').select('user_id, document, version').in('user_id', some)),
    byIds<ProfileRow>(ids, (some) => supabaseAdmin.from('supporter_profiles').select('user_id, region_code, skill_areas').in('user_id', some).eq('status', 'ACTIVE')),
    byIds<{ user_id: string; organization_id: string }>(ids, (some) => supabaseAdmin.from('organization_memberships').select('user_id, organization_id').in('user_id', some).eq('status', 'ACTIVE')),
  ])
  const orgIds = memberships.map((m) => m.organization_id)
  const [orgs, areas] = await Promise.all([
    byIds<OrgRow>(orgIds, (some) => supabaseAdmin.from('organizations').select('id, status, vetting_status, application, prefecture, issue_areas').in('id', some)),
    // 1 つの団体に何行もあるので、続きも読む
    byIds<ServiceAreaRow & { organization_id: string }>(orgIds, async (some) => ({
      data: await allRows((from, to) => supabaseAdmin.from('supporter_service_areas').select('organization_id, region_code, is_nationwide').in('organization_id', some).order('id').range(from, to)), error: null,
    })),
  ])
  const today = todayInTokyo()
  const supporters: { user: MailTarget; faces: MatchFace[] }[] = []
  for (const u of users) {
    if (u.role !== 'PERSON' || u.withdrawn_at || u.is_suspended || !canSupportAtAge(currentAge(u.age_years, u.age_base_date, today))) continue
    const agreed = consentStatus(consents.filter((c) => c.user_id === u.id))
    if (!agreed.terms || !agreed.supporter) continue
    const individual = profiles.filter((p) => p.user_id === u.id).map((p): MatchFace => ({
      face: { kind: 'INDIVIDUAL', userId: u.id, profileActive: true }, areas: p.skill_areas ?? [], regionCodes: p.region_code ? [p.region_code] : [], nationwide: false,
    }))
    const members = memberships.filter((m) => m.user_id === u.id).flatMap((m): MatchFace[] => {
      const org = orgs.find((o) => o.id === m.organization_id)
      if (!org || !isListedSupporter(org)) return []
      const { nationwide, regionCodes } = effectiveServiceAreas(areas.filter((a) => a.organization_id === org.id), org.prefecture)
      return [{ face: { kind: 'ORGANIZATION', userId: u.id, organizationId: org.id, organizationApproved: true, membershipActive: true, mfaVerified: false }, areas: org.issue_areas ?? [], nationwide, regionCodes }]
    })
    const faces = [...individual, ...members].filter(isMatchable)
    if (faces.length > 0) supporters.push({ user: { id: u.id, auth_user_id: u.auth_user_id, locale: u.locale }, faces })
  }
  return supporters
}

export async function sendMatchMail(): Promise<{ cases: number; targets: number; sent: number }> {
  // 送り口がない環境では、印を付けない(付けると、だれにも知らせないまま済んだことになる)
  const mailer = await openMailer()
  if (!mailer) return { cases: 0, targets: 0, sent: 0 }
  const supporters = await matchMailSupporters()
  const { data, error } = await supabaseAdmin.rpc('claim_match_notices')
  if (error) throw error
  const cases = data as MatchCase[]
  if (cases.length === 0) return { cases: 0, targets: 0, sent: 0 }

  const count = (faces: MatchFace[], authenticator: boolean) => countMatches(cases, faces, { authenticator, requireMfaForSensitive: requireMfaForSensitive() })
  // 登録の有無は Auth を 1 人ずつ読むので、数が変わる人の分だけを読む。読めなかった人は「登録していない」とみなす
  const enrolled = await usersWithAuthenticator(supporters.filter((s) => count(s.faces, true) > count(s.faces, false)).map((s) => s.user.id))
  const targets = supporters.map((s) => ({ ...s.user, count: count(s.faces, enrolled.has(s.user.id)) })).filter((u) => u.count > 0)
  return { cases: cases.length, targets: targets.length, sent: await notifyMatches(mailer, targets) }
}
