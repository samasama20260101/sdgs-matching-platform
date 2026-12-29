import 'server-only'

// 相談する側に見せる相談の中身(申し出・つなぎ先の同意・進み具合)。支え手の連絡先は持っていないので渡しようがない
import { supabaseAdmin } from '@/lib/supabase/server'
import { MAX_SUPPORTERS_PER_CASE } from '@/lib/domain/offers'
import type { CaseRow, OfferRow } from './caseAccess'
import { photoUrlOf } from '@/lib/server/supporterPhotos'
import { loadAddenda, loadOutcome, type CaseAddendum } from './caseAddenda'
import { parseSystemMessage } from './messages'
import { offersShownToConsultee, withFacePhoto } from './individualIdentity'

export type ConsulteeOffer = {
  id: string
  status: OfferRow['status']
  kind: OfferRow['supporter_kind']
  // 退会した個人の支え手は withdrawn で、name は空(画面の言語で「退会した人」と出す)
  name: string
  withdrawn: boolean
  // 支援団体の写真の公開のアドレス(#178)。個人の支え手と写真のない団体は null
  photoUrl: string | null
  // 個人の支え手の顔写真があるか。写真は /api/cases/[id]/offers/[offerId]/photo で読む
  facePhoto: boolean
  orgType: string | null
  approved: boolean
  phoneVerified: boolean
  remoteOk: boolean
  message: string
  acceptedOrder: number | null
  invitedByName: string | null
  createdAt: string
}

export type ConsulteeReferral = { entryId: string; name: string; toldAt: string | null }

export type ConsulteeCaseView = {
  id: string
  displayId: string
  title: string
  status: CaseRow['status']
  subjectType: CaseRow['subject_type']
  subjectName: string | null
  description: string
  // 届けたあとの書き足し(#193、古い順)
  addenda: CaseAddendum[]
  // 相談者が解決のときか解決のあとに書いた、講じた対策とその後の経過
  outcome: CaseAddendum | null
  indicators: string[]
  indicatorTexts: string[]
  since: string | null
  wish: string | null
  isMinor: boolean
  urgent: boolean
  createdAt: string
  supporterResolvedAt: string | null
  resolvedAt: string | null
  regionCode: string | null
  country: string | null
  offers: ConsulteeOffer[]
  acceptedCount: number
  // 支えていた団体の契約を運営が解除して、受付中に戻った相談では、その団体の名前。ほかは null(受付中の画面にはやりとりが出ないので、ここで渡す)
  stoppedSupporter: string | null
  maxSupporters: number
  // 「運営から伝えてもらう」を選んだ団体(頼んだ順)。toldAt = 運営が団体に伝えたと記録した時刻。だれが伝えたかと、運営のメモは返さない
  referrals: ConsulteeReferral[]
  thanked: boolean
  // ありがとうを贈る相手がいるか。選んだ支え手の受け持つ人が、みんな退会していれば false
  canThank: boolean
}

// 最後の知らせが「支え手が続けられなくなり、受付中に戻った」(v2_51)なら、その団体の名前
async function loadStoppedSupporter(caseId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('messages').select('content').eq('case_id', caseId).eq('message_type', 'SYSTEM').order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  const last = parseSystemMessage((data?.content as string | undefined) ?? '')
  return last?.key === 'supporterStoppedAlone' ? last.params.name ?? null : null
}

export async function buildConsulteeView(c: CaseRow): Promise<ConsulteeCaseView> {
  const [{ data: offerRows, error: oErr }, { data: referrals, error: rErr }, { count: thanksCount, error: tErr }, addenda, outcome, stoppedSupporter] = await Promise.all([
    supabaseAdmin
      .from('offers')
      .select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status, accepted_order, message, invited_by_offer_id, created_at')
      .eq('case_id', c.id)
      .in('status', ['PENDING', 'ACCEPTED'])
      .order('created_at', { ascending: true }),
    supabaseAdmin.from('case_referrals').select('directory_entry_id, status, handled_at').eq('case_id', c.id).neq('status', 'WITHDRAWN').order('consented_at', { ascending: true }),
    supabaseAdmin.from('supporter_badges').select('id', { count: 'exact', head: true }).eq('case_id', c.id),
    loadAddenda(c.id),
    c.status === 'RESOLVED' ? loadOutcome(c.id) : null,
    c.status === 'OPEN' ? loadStoppedSupporter(c.id) : null,
  ])
  if (oErr) throw oErr
  if (rErr) throw rErr
  if (tErr) throw tErr
  const offers = (offerRows ?? []) as OfferRow[]

  const orgIds = [...new Set([...offers.map((o) => o.supporter_organization_id), c.subject_organization_id].filter((v): v is string => Boolean(v)))]
  const individualIds = offers.filter((o) => o.supporter_kind === 'INDIVIDUAL').map((o) => o.supporter_user_id)
  const entryIds = (referrals ?? []).map((r) => r.directory_entry_id as string)
  const [{ data: orgs, error: gErr }, { data: profiles, error: pErr }, { data: entries, error: eErr }] = await Promise.all([
    orgIds.length ? supabaseAdmin.from('organizations').select('id, name, org_type, vetting_status, remote_ok, photo_path').in('id', orgIds) : Promise.resolve({ data: [], error: null }),
    individualIds.length ? supabaseAdmin.from('supporter_profiles').select('user_id, real_name, phone_verified_at, remote_ok').in('user_id', individualIds) : Promise.resolve({ data: [], error: null }),
    // 相談者が自分で頼んだ団体なので、あとで掲載をやめていても名前を出す
    entryIds.length ? supabaseAdmin.from('directory_entries').select('id, name').in('id', entryIds) : Promise.resolve({ data: [], error: null }),
  ])
  if (gErr) throw gErr
  if (pErr) throw pErr
  if (eErr) throw eErr
  const entryName = new Map((entries ?? []).map((e) => [e.id as string, e.name as string]))
  // 選べない申し出(止めた支え手など)は出さない。選んだあとの支え手は、やりとりが残っているので出す。
  // 個人の支え手の本名と顔写真を見せる範囲もここで決まる(individualIdentity.ts)
  const [{ data: gone, error: wErr }, shown, faces] = await Promise.all([
    offers.length > 0
      ? supabaseAdmin.from('users').select('id').in('id', [...new Set(offers.map((o) => o.supporter_user_id))]).not('withdrawn_at', 'is', null)
      : Promise.resolve({ data: [], error: null }),
    offersShownToConsultee(c.status, offers),
    withFacePhoto(individualIds),
  ])
  if (wErr) throw wErr
  const goneIds = new Set((gone ?? []).map((u) => u.id as string))
  const orgById = new Map((orgs ?? []).map((o) => [o.id as string, o]))
  const profileById = new Map((profiles ?? []).map((p) => [p.user_id as string, p]))

  const nameOf = (o: OfferRow) =>
    o.supporter_kind === 'ORGANIZATION'
      ? (orgById.get(o.supporter_organization_id ?? '')?.name as string | undefined) ?? '—'
      : (profileById.get(o.supporter_user_id)?.real_name as string | undefined) ?? '—'
  const byId = new Map(offers.map((o) => [o.id, o]))

  const view: ConsulteeOffer[] = shown.map((o) => {
    const org = o.supporter_organization_id ? orgById.get(o.supporter_organization_id) : undefined
    const profile = o.supporter_kind === 'INDIVIDUAL' ? profileById.get(o.supporter_user_id) : undefined
    const inviter = o.invited_by_offer_id ? byId.get(o.invited_by_offer_id) : undefined
    return {
      id: o.id,
      status: o.status,
      kind: o.supporter_kind,
      name: o.supporter_kind === 'INDIVIDUAL' && goneIds.has(o.supporter_user_id) ? '' : nameOf(o),
      withdrawn: o.supporter_kind === 'INDIVIDUAL' && goneIds.has(o.supporter_user_id),
      photoUrl: o.supporter_kind === 'ORGANIZATION' ? photoUrlOf(org?.photo_path as string | null | undefined) : null,
      facePhoto: o.supporter_kind === 'INDIVIDUAL' && faces.has(o.supporter_user_id),
      orgType: (org?.org_type as string | undefined) ?? null,
      approved: org?.vetting_status === 'APPROVED',
      phoneVerified: Boolean(profile?.phone_verified_at),
      remoteOk: Boolean(org?.remote_ok ?? profile?.remote_ok),
      message: o.message,
      acceptedOrder: o.accepted_order,
      invitedByName: inviter ? nameOf(inviter) : null,
      createdAt: o.created_at,
    }
  })
  const intake = c.intake_qna ?? {}
  // AI が選んだ指標(#133 から)は相談者に見せない(相談者に SDGs を意識させない)。本人が選んだ v2 の初めの相談だけ出す
  const selfPicked = intake.indicator_source !== 'AI'
  return {
    id: c.id,
    displayId: c.display_id,
    title: c.title,
    status: c.status,
    subjectType: c.subject_type,
    subjectName: c.subject_organization_id ? ((orgById.get(c.subject_organization_id)?.name as string | undefined) ?? null) : null,
    description: c.description_free,
    addenda,
    outcome,
    indicators: selfPicked ? intake.indicators ?? [] : [],
    indicatorTexts: selfPicked ? intake.indicator_texts ?? [] : [],
    since: intake.since ?? null,
    wish: intake.wish ?? null,
    isMinor: c.is_minor,
    urgent: c.urgency === 'High',
    createdAt: c.created_at,
    supporterResolvedAt: c.supporter_resolved_at,
    resolvedAt: c.resolved_at,
    regionCode: c.region_code,
    country: c.region_country,
    offers: view,
    stoppedSupporter,
    acceptedCount: view.filter((o) => o.status === 'ACCEPTED').length,
    maxSupporters: MAX_SUPPORTERS_PER_CASE,
    referrals: (referrals ?? []).map((r) => ({
      entryId: r.directory_entry_id as string,
      name: entryName.get(r.directory_entry_id as string) ?? '—',
      toldAt: r.status === 'CONTACTED' || r.status === 'DONE' ? (r.handled_at as string | null) : null,
    })),
    thanked: (thanksCount ?? 0) > 0,
    canThank: offers.some((o) => o.status === 'ACCEPTED' && !goneIds.has(o.supporter_user_id)),
  }
}
