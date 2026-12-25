import 'server-only'

// わたしの相談(相談する側)。本人の相談と、今いる団体が会社・地域として相談したもの(同じ団体のメンバーにも見える、盤 05b)、
// 今いる団体が代理で登録した相談。代理の相談は、詳細(caseAccess.ts)と同じ関門を通し、まだ読めないものは題も本文の書き出しも返さない(#229)
import { supabaseAdmin } from '@/lib/supabase/server'
import type { MyCaseItem } from '@/components/consult/MyCases'
import { lastMessagesFor } from './lastMessages'
import { shortTitle } from '@/lib/domain/intake'
import { canSupportNow, loadFaces } from '@/lib/faces'
import { consulteeWithdrew, proxyCaseAccess, type ProxyCaseAccess } from '@/lib/domain/visibility'
import { organizationSupporterFace, type CaseViewer } from './caseAccess'
import { requireMfaForSensitive } from './mfaPolicy'

type Row = {
  id: string
  title: string
  status: MyCaseItem['status']
  subject_type: MyCaseItem['subjectType']
  subject_organization_id: string | null
  proxy_organization_id: string | null
  owner_user_id: string | null
  assignee_user_id: string | null
  supporter_resolved_at: string | null
  created_at: string
  description_free: string | null
  intake_qna: { indicators?: string[] } | null
  is_sensitive: boolean
  is_minor: boolean
  consultee_withdrawn_at: string | null
}

const isProxyRow = (r: Row) => !r.owner_user_id && Boolean(r.proxy_organization_id)

// 代理の相談ごとの見え方。代理の相談がなければ、顔と年齢は読まない
async function proxyAccessOf(rows: readonly Row[], viewer: CaseViewer): Promise<Map<string, ProxyCaseAccess>> {
  const proxies = rows.filter(isProxyRow)
  if (proxies.length === 0) return new Map()
  const userId = viewer.appUser.id
  const [faces, allowed] = await Promise.all([loadFaces(userId), canSupportNow(userId)])
  const options = { canSupportNow: allowed, supporterConsent: viewer.consents.supporter, requireMfaForSensitive: requireMfaForSensitive() }
  return new Map(proxies.map((r) => [r.id, proxyCaseAccess(r, organizationSupporterFace(faces, r.proxy_organization_id, userId, viewer.aal), options)]))
}

export async function consulteeOrganizationIds(userId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('organization_memberships')
    .select('organization_id')
    .eq('user_id', userId)
    .eq('status', 'ACTIVE')
  if (error) throw error
  return (data ?? []).map((m) => m.organization_id as string)
}

export async function listMyCases(viewer: CaseViewer): Promise<MyCaseItem[]> {
  const userId = viewer.appUser.id
  const orgIds = await consulteeOrganizationIds(userId)
  const filters = [`and(owner_user_id.eq.${userId},subject_type.eq.PERSON)`]
  if (orgIds.length > 0) {
    filters.push(`subject_organization_id.in.(${orgIds.join(',')})`)
    filters.push(`and(owner_user_id.is.null,proxy_organization_id.in.(${orgIds.join(',')}))`)
  }
  const { data, error } = await supabaseAdmin
    .from('cases')
    .select('id, title, status, subject_type, subject_organization_id, proxy_organization_id, owner_user_id, assignee_user_id, supporter_resolved_at, created_at, description_free, intake_qna, is_sensitive, is_minor, consultee_withdrawn_at')
    .or(filters.join(','))
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  // 退会で閉じた会社・地域の相談は、そこに名前の残っている人(止められていて、あとで戻った人)にも出さない(#224)
  const found = ((data ?? []) as Row[]).filter((r) => !consulteeWithdrew(r))
  const proxyAccess = await proxyAccessOf(found, viewer)
  const rows = found.filter((r) => proxyAccess.get(r.id) !== 'NONE')
  if (rows.length === 0) return []
  const lockOf = (r: Row): MyCaseItem['locked'] => {
    const access = proxyAccess.get(r.id)
    return access === 'CONSENT' ? 'CONSENT' : access === 'LOCKED' ? 'MFA' : null
  }

  // まだ読めない代理の相談は、申し出の数も最後のメッセージも読まない
  const ids = rows.filter((r) => lockOf(r) === null).map((r) => r.id)
  const subjectOrgIds = [...new Set(rows.map((r) => r.subject_organization_id ?? (r.owner_user_id ? null : r.proxy_organization_id)).filter((v): v is string => Boolean(v)))]
  const [{ data: offers, error: oErr }, { data: orgs, error: gErr }, last] = await Promise.all([
    ids.length > 0
      ? supabaseAdmin.from('offers').select('case_id, status').in('case_id', ids).in('status', ['PENDING', 'INVITED'])
      : Promise.resolve({ data: [] as { case_id: string; status: string }[], error: null }),
    subjectOrgIds.length > 0
      ? supabaseAdmin.from('organizations').select('id, name').in('id', subjectOrgIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
    lastMessagesFor(ids),
  ])
  if (oErr) throw oErr
  if (gErr) throw gErr
  const pending = new Map<string, number>()
  for (const o of offers ?? []) pending.set(o.case_id as string, (pending.get(o.case_id as string) ?? 0) + 1)
  const orgName = new Map((orgs ?? []).map((o) => [o.id, o.name]))

  return rows.map((r) => {
    const locked = lockOf(r)
    return {
      id: r.id,
      locked,
      title: locked ? null : r.title,
      firstIndicator: locked ? null : r.intake_qna?.indicators?.[0] ?? null,
      ownWords: !locked && r.description_free ? shortTitle(r.description_free) : null,
      status: r.status,
      subjectType: r.subject_type,
      subjectName: r.subject_organization_id
        ? orgName.get(r.subject_organization_id) ?? null
        : !r.owner_user_id && r.proxy_organization_id ? orgName.get(r.proxy_organization_id) ?? null : null,
      isProxy: isProxyRow(r),
      pendingOffers: pending.get(r.id) ?? 0,
      lastMessage: last.get(r.id) ?? null,
      // 相談を決められる人(caseAccess.ts の canDecide と同じ)にだけ、解決を確かめてもらう
      resolveAsked: !locked && r.status === 'MATCHED' && r.supporter_resolved_at !== null && (r.subject_type === 'PERSON' && r.owner_user_id === userId || r.assignee_user_id === userId),
      createdAt: r.created_at,
    }
  })
}
