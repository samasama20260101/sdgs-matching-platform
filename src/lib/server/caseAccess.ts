import 'server-only'

// 相談に、だれがどの立場で関われるか(相談する側・選ばれた支え手)。やりとりと相談の詳細の API はここを通す。
// 支える側から相談を「さがす」ときの見える範囲は src/lib/domain/visibility.ts(選ばれる前の話)。
//   相談する側: 本人の相談の持ち主 / 会社・地域の相談の団体に今いるメンバー / 代理登録の団体のメンバー(本人が引き継ぐまで)
//   選ばれた支え手: 選ばれた(ACCEPTED)個人の支え手 / 選ばれた団体に今いるメンバー(抜けた日から読めない、盤 65)
// 代理登録の団体のメンバーは、読むのが支える側の人なので、支える側と同じ関門を通す(visibility.ts の proxyCaseAccess、#229)
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportNow, loadFaces, type Faces } from '@/lib/faces'
import { consulteeWithdrew, proxyCaseAccess, supporterCaseAccess, type SupporterFace } from '@/lib/domain/visibility'
import { requireMfaForSensitive } from './mfaPolicy'

export const CASE_COLUMNS =
  'id, display_id, owner_user_id, assignee_user_id, subject_type, subject_organization_id, proxy_organization_id, title, description_free, status, visibility, urgency, intake_qna, is_sensitive, is_minor, affected_population, region_country, region_code, municipality_code, locale, created_at, started_at, resolved_at, supporter_resolved_at, entry_code, consultee_withdrawn_at'

export type CaseRow = {
  id: string
  display_id: string
  owner_user_id: string | null
  assignee_user_id: string | null
  subject_type: 'PERSON' | 'COMPANY' | 'COMMUNITY' | 'NATION'
  subject_organization_id: string | null
  proxy_organization_id: string | null
  title: string
  description_free: string
  status: 'OPEN' | 'MATCHED' | 'RESOLVED' | 'CLOSED' | 'CANCELLED'
  visibility: string
  urgency: string | null
  // indicators は分類に使う指標。indicator_source が AI なら届けるときに AI が選んだもの(#133)、なければ本人が選んだもの(v2 の初め)
  intake_qna: { indicators?: string[]; indicator_texts?: string[]; indicator_source?: 'AI'; since?: string | null; wish?: string | null } | null
  is_sensitive: boolean
  is_minor: boolean
  affected_population: number
  region_country: string | null
  region_code: string | null
  municipality_code: string | null
  locale: string
  created_at: string
  started_at: string | null
  resolved_at: string | null
  supporter_resolved_at: string | null
  entry_code: string | null
  // 相談者が退会した日時(#224)。題・本文などは残っていても、読めるのは運営だけ(visibility.ts の consulteeWithdrew)
  consultee_withdrawn_at: string | null
}

export type OfferRow = {
  id: string
  case_id: string
  supporter_kind: 'ORGANIZATION' | 'INDIVIDUAL'
  supporter_user_id: string
  supporter_organization_id: string | null
  status: 'PENDING' | 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN'
  accepted_order: number | null
  // 選ばれた時刻と、主担当を引き継いだ時刻(v2_47)。支える側の画面(supportCases.ts)でだけ読む
  accepted_at?: string | null
  lead_handed_at?: string | null
  message: string
  invited_by_offer_id: string | null
  // 見送った(招待を断った)人。一覧の札の出し分け(decorate)でだけ読む
  declined_by_user_id?: string | null
  created_at: string
}

export type CaseAccess =
  // viaProxy: 代理で登録した団体のメンバーとして開いた(本人がまだ引き継いでいない)
  | { role: 'CONSULTEE'; caseRow: CaseRow; canDecide: boolean; viaProxy: boolean }
  | { role: 'SUPPORTER'; caseRow: CaseRow; offer: OfferRow; organizationId: string | null; isLead: boolean }

// 立場はあるが、先に済ませることがある: 支え手向け利用規約への同意(CONSENT)・2段階認証(MFA)。
// API は caseBlockedResponse(supportAuth.ts)で返し、相談の中身は返さない
export type CaseBlocked = { role: 'BLOCKED'; reason: 'CONSENT' | 'MFA' }

// requireActiveAppUser が返すもののうち、見える範囲を決めるのに使う分
export type CaseViewer = { appUser: { id: string }; aal: 'aal1' | 'aal2'; consents: { supporter: boolean } }

// 団体の一員としての支える側の顔。相談のための団体は支え手として相談を開けない(#131)
export function organizationSupporterFace(faces: Faces, organizationId: string | null, userId: string, aal: 'aal1' | 'aal2'): Extract<SupporterFace, { kind: 'ORGANIZATION' }> | null {
  const org = faces.organizations.find((o) => o.organizationId === organizationId && o.supporter)
  return org
    ? { kind: 'ORGANIZATION', userId, organizationId: org.organizationId, organizationApproved: org.canSupport, keepsOngoing: org.keepsOngoing, membershipActive: true, mfaVerified: aal === 'aal2' }
    : null
}

async function activeOrgIds(userId: string): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('organization_memberships')
    .select('organization_id')
    .eq('user_id', userId)
    .eq('status', 'ACTIVE')
  if (error) throw error
  return new Set((data ?? []).map((m) => m.organization_id as string))
}

export async function loadCase(caseId: string): Promise<CaseRow | null> {
  const { data, error } = await supabaseAdmin.from('cases').select(CASE_COLUMNS).eq('id', caseId).maybeSingle<CaseRow>()
  if (error) throw error
  return data
}

// 相談に入れるか(相談した側 / 選ばれた支え手)。支え手の側は、選ばれていることに加えて、
// 見える範囲の決まり(visibility.ts)を通す: 団体の承認と状態、個人の支え手の登録の状態、機微な相談の2段階認証(aal)。
// これを通さないと、止めた団体や 2段階認証をしていない人が、選ばれた相談のやりとりを読めてしまう。
// 支え手向け利用規約に同意していない人も、読み書きともここで止める(#229)。
// 相談者が退会した相談は、選ばれていた支え手にも、閉じた会社・地域に残っていた人にも、入れない相談として返す(#224)
export async function resolveCaseAccess(viewer: CaseViewer, caseId: string): Promise<CaseAccess | CaseBlocked | null> {
  const { appUser: { id: userId }, aal, consents } = viewer
  const caseRow = await loadCase(caseId)
  if (!caseRow || consulteeWithdrew(caseRow)) return null
  const orgIds = await activeOrgIds(userId)

  if (caseRow.subject_type === 'PERSON' && caseRow.owner_user_id === userId) {
    return { role: 'CONSULTEE', caseRow, canDecide: true, viaProxy: false }
  }
  if (caseRow.subject_organization_id && orgIds.has(caseRow.subject_organization_id)) {
    // 申し出を選ぶ・解決を確定するのは担当者(替わったら管理者が付け替える)
    return { role: 'CONSULTEE', caseRow, canDecide: caseRow.assignee_user_id === userId, viaProxy: false }
  }
  if (!caseRow.owner_user_id && caseRow.proxy_organization_id && orgIds.has(caseRow.proxy_organization_id)) {
    const [faces, allowed] = await Promise.all([loadFaces(userId), canSupportNow(userId)])
    const access = proxyCaseAccess(caseRow, organizationSupporterFace(faces, caseRow.proxy_organization_id, userId, aal), {
      canSupportNow: allowed, supporterConsent: consents.supporter, requireMfaForSensitive: requireMfaForSensitive(),
    })
    if (access === 'CONSENT') return { role: 'BLOCKED', reason: 'CONSENT' }
    if (access === 'LOCKED') return { role: 'BLOCKED', reason: 'MFA' }
    // 代理の相談は、登録した人(担当者)が本人に代わって選ぶ
    if (access === 'FULL') return { role: 'CONSULTEE', caseRow, canDecide: caseRow.assignee_user_id === userId, viaProxy: true }
    // その団体としては開けない。別の団体の一員・個人として選ばれているかは、下で確かめる
  }

  const { data: offers, error } = await supabaseAdmin
    .from('offers')
    .select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status, accepted_order, message, invited_by_offer_id, created_at')
    .eq('case_id', caseId)
    .eq('status', 'ACCEPTED')
  if (error) throw error
  const accepted = (offers ?? []) as OfferRow[]
  const mine = accepted.find((o) =>
    (o.supporter_kind === 'INDIVIDUAL' && o.supporter_user_id === userId)
    || (o.supporter_kind === 'ORGANIZATION' && o.supporter_organization_id !== null && orgIds.has(o.supporter_organization_id)))
  if (!mine) return null
  const [faces, allowed] = await Promise.all([loadFaces(userId), canSupportNow(userId)])
  if (!allowed) return null
  const face: SupporterFace | null = mine.supporter_kind === 'INDIVIDUAL'
    ? (faces.individual ? { kind: 'INDIVIDUAL', userId, profileActive: faces.individual.status === 'ACTIVE' } : null)
    : organizationSupporterFace(faces, mine.supporter_organization_id, userId, aal)
  if (!face || supporterCaseAccess(caseRow, face, { involved: true, supporting: true, requireMfaForSensitive: requireMfaForSensitive() }) !== 'FULL') return null
  if (!consents.supporter) return { role: 'BLOCKED', reason: 'CONSENT' }
  return { role: 'SUPPORTER', caseRow, offer: mine, organizationId: mine.supporter_organization_id, isLead: mine.accepted_order === 1 }
}
