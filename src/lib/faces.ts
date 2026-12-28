import 'server-only'

// 1人1アカウントの「支える側の顔」(盤 03): 団体の一員(複数可)と個人の支え手。
// 相談する顔は全員が持つ。運営(ADMIN)は支える顔も相談する顔も持たない。
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { isSupporterPurpose } from '@/lib/domain/publicSupporter'
import { canApplyAsSupporter } from '@/lib/domain/orgVetting'
import { supportStanding, upcomingStart } from '@/lib/domain/coordinator'
import { loadContractPeriods } from '@/lib/server/coordinatorContracts'

export type OrganizationFace = {
  kind: 'ORGANIZATION'
  organizationId: string
  organizationName: string
  orgType: string
  vettingStatus: string
  role: 'OWNER' | 'MEMBER'
  membershipId: string
  // 相談を見て申し出られるか(審査で承認済み、または有効なコーディネーターの契約がある。#212)
  canSupport: boolean
  // コーディネーターの画面を使えるか(有効な契約がある)
  isCoordinator: boolean
  // 契約が終わった団体(支援中の相談だけは最後まで開ける)
  keepsOngoing: boolean
  // コーディネーターの契約の確認を待っている(#212)
  contractRequested: boolean
  // 運営が確認した、まだ始まっていない契約の開始日
  contractStartsOn: string | null
  // 支え手の団体か(#131)。相談のための団体(false)は、会社・地域として相談するときだけ使い、支える側の顔にしない
  supporter: boolean
  // この団体で支え手の申し込みができるか(相談のための団体の管理の人)
  canApplySupporter: boolean
  // 支援団体の公開ページに載せている自分の名前(v2_44)
  publicName: string | null
}

export type IndividualFace = {
  kind: 'INDIVIDUAL'
  realName: string
  phoneVerified: boolean
  status: 'ACTIVE' | 'SUSPENDED'
  // 顔写真を載せているか。置き場所は渡さない(v2_43)
  hasPhoto: boolean
}

export type Faces = {
  organizations: OrganizationFace[]
  individual: IndividualFace | null
}

type MembershipRow = {
  id: string
  role: string
  organization_id: string
  public_name: string | null
  organizations: { id: string; name: string; org_type: string; vetting_status: string; status: string; application: unknown } | null
}

// 今の年齢で支える側として活動できるか。読めないときは止める側に倒す。
// loadFaces は会社・地域として相談するときにも使うので、ここでは絞らない(18歳未満でも相談はできる)
export async function canSupportNow(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('users').select('age_years, age_base_date').eq('id', userId).single()
  if (error) {
    console.error('[faces] age', error)
    return false
  }
  return canSupportAtAge(currentAge(data.age_years as number | null, data.age_base_date as string | null, todayInTokyo()))
}

export async function loadFaces(userId: string): Promise<Faces> {
  const [{ data: memberships, error: mErr }, { data: profile, error: pErr }] = await Promise.all([
    supabaseAdmin
      .from('organization_memberships')
      .select('id, role, organization_id, public_name, organizations(id, name, org_type, vetting_status, status, application)')
      .eq('user_id', userId)
      .eq('status', 'ACTIVE'),
    supabaseAdmin
      .from('supporter_profiles')
      .select('real_name, phone_verified_at, status, photo_path')
      .eq('user_id', userId)
      .maybeSingle(),
  ])
  if (mErr) throw mErr
  if (pErr) throw pErr

  const rows = (memberships ?? []) as unknown as MembershipRow[]
  const orgIds = rows.map((m) => m.organization_id)
  const contracts = await loadContractPeriods(orgIds)
  const today = todayInTokyo()

  const organizations: OrganizationFace[] = rows.flatMap((m) => {
    const org = m.organizations
    if (!org || org.status === 'ARCHIVED') return []
    const role: OrganizationFace['role'] = m.role === 'OWNER' ? 'OWNER' : 'MEMBER'
    return [{
      kind: 'ORGANIZATION' as const,
      organizationId: m.organization_id,
      organizationName: org.name,
      orgType: org.org_type,
      vettingStatus: org.vetting_status,
      role,
      membershipId: m.id,
      ...supportStanding(org.vetting_status, contracts.get(m.organization_id) ?? [], today),
      contractRequested: (contracts.get(m.organization_id) ?? []).some((c) => c.status === 'REQUESTED'),
      contractStartsOn: upcomingStart(contracts.get(m.organization_id) ?? [], today),
      supporter: isSupporterPurpose(org.application),
      canApplySupporter: canApplyAsSupporter({ application: org.application, vettingStatus: org.vetting_status, status: org.status, role }),
      publicName: m.public_name ?? null,
    }]
  })

  const individual: IndividualFace | null = profile
    ? {
        kind: 'INDIVIDUAL',
        realName: profile.real_name as string,
        phoneVerified: Boolean(profile.phone_verified_at),
        status: profile.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
        hasPhoto: Boolean(profile.photo_path),
      }
    : null

  return { organizations, individual }
}
