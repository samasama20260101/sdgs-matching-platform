// 運営｜相談の中身(運営への知らせのリンクの行き先)。2段階認証まで済んだ運営だけが読める。
// GET: 番号・状態・主体・印・分野と指標・AI の分類・本文・入口・言語と地域・申し出・つなぎ先の同意。開いたことを audit_logs に残す
// PATCH { sensitive }: 機微の扱いを運営が直す(AI で分類できず機微にした相談など。#133)。理由の付け方は src/lib/domain/sensitivity.ts
// 相談の時点の AI の要約は作らなくなった(#134)。前に作った要約も出さない(本文をそのまま読む)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { optionsFor, type SubjectType } from '@/lib/domain/intake'
import { isUnhandedProxy } from '@/lib/domain/organizationContact'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { normalizeReasons, markSensitiveByAdmin } from '@/lib/domain/sensitivity'
import { areaLabels } from '@/lib/server/opsNotifyFormat'
import { withoutUnchoosable } from '@/lib/server/offerStanding'
import { entryNotes, mayTell } from '@/lib/domain/tellReferral'
import { loadAddenda, loadOutcome } from '@/lib/server/caseAddenda'
import { logAdminCaseView } from '@/lib/server/caseViewLog'
import { companyListingsEnabled } from '@/lib/companyListingsEnabled'
import { loadCompanyRecord } from '@/lib/server/companyListings'
import { sendLeadNoticesSoon } from '@/lib/server/leadNotices'
import { escalateSoon } from '@/lib/server/unmatchedCases'

const patchSchema = z.object({ sensitive: z.literal(true) }).strict()

const CASE_COLUMNS = 'id, owner_user_id, display_id, title, status, subject_type, subject_organization_id, proxy_organization_id, description_free, intake_qna, urgency, is_minor, is_sensitive, sensitive_reasons, region_country, region_code, municipality_code, locale, entry_channel, entry_code, created_at, escalated_at, supporter_resolved_at, resolved_at, ai_sdg_suggestion, consultee_withdrawn_at, cancel_reason, cancel_reason_note'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: c, error } = await supabaseAdmin.from('cases').select(CASE_COLUMNS).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const [indicators, offers, referrals, region, suggestions, municipality, addenda, outcome, companies] = await Promise.all([
    supabaseAdmin.from('case_indicators').select('indicator_code, source, status, confidence, reason').eq('case_id', id).order('created_at', { ascending: true }),
    supabaseAdmin.from('offers').select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status, accepted_order, created_at').eq('case_id', id).order('created_at', { ascending: true }),
    supabaseAdmin.from('case_referrals').select('id, status, consented_at, handled_at, handled_by_user_id, directory_entries(name, phone, kind, website_url, visibility, verification_status)').eq('case_id', id).order('consented_at', { ascending: true }),
    c.region_code ? supabaseAdmin.from('regions').select('name_local').eq('code', c.region_code).maybeSingle() : Promise.resolve({ data: null, error: null }),
    // 相談者に提案した支援団体(#138)
    supabaseAdmin.from('case_suggestions').select('directory_entry_id, rank, reason, method, directory_entries(name, phone, website_url)').eq('case_id', id).order('rank', { ascending: true }),
    c.municipality_code ? supabaseAdmin.from('municipalities').select('name').eq('code', c.municipality_code).maybeSingle() : Promise.resolve({ data: null, error: null }),
    // 届けたあとの書き足し(#193)
    loadAddenda(id).then((rows) => ({ data: rows, error: null }), (error: unknown) => ({ data: null, error })),
    // 解決のあとの経過(v2_49)
    loadOutcome(id).then((row) => ({ data: row, error: null }), (error: unknown) => ({ data: null, error })),
    // 選んだサービスの種類と、相談者に見せた会社(#207)
    companyListingsEnabled() ? loadCompanyRecord(id).then((row) => ({ data: row, error: null }), (error: unknown) => ({ data: null, error })) : { data: null, error: null },
  ])
  const failed = indicators.error ?? offers.error ?? referrals.error ?? region.error ?? suggestions.error ?? municipality.error ?? addenda.error ?? outcome.error ?? companies.error
  if (failed) {
    console.error('[api/admin/cases/[id]]', failed)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }

  const offerRows = offers.data ?? []
  const orgIds = [...new Set([c.subject_organization_id, c.proxy_organization_id, ...offerRows.map((o) => o.supporter_organization_id)].filter((v): v is string => Boolean(v)))]
  const individualIds = offerRows.filter((o) => o.supporter_kind === 'INDIVIDUAL').map((o) => o.supporter_user_id as string)
  const tellerIds = [...new Set((referrals.data ?? []).map((r) => r.handled_by_user_id as string | null).filter((v): v is string => Boolean(v)))]
  // 相談者の呼び名は、団体に伝えるときにだけ返す
  const consulteeId = mayTell(c) && (referrals.data ?? []).length > 0 ? c.owner_user_id as string | null : null
  const [orgs, profiles, users] = await Promise.all([
    orgIds.length ? supabaseAdmin.from('organizations').select('id, name').in('id', orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
    individualIds.length ? supabaseAdmin.from('supporter_profiles').select('user_id, real_name, photo_path').in('user_id', individualIds) : Promise.resolve({ data: [] as { user_id: string; real_name: string; photo_path: string | null }[], error: null }),
    tellerIds.length || consulteeId ? supabaseAdmin.from('users').select('id, display_name').in('id', [...tellerIds, ...(consulteeId ? [consulteeId] : [])]) : Promise.resolve({ data: [] as { id: string; display_name: string | null }[], error: null }),
  ])
  if (orgs.error ?? profiles.error ?? users.error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  // 相談者に出している申し出(止めた支え手・相談を開けなくなった支え手の、待っている申し出を除く)
  const choosable = await withoutUnchoosable((offers.data ?? []) as { id: string; case_id: string; supporter_kind: string; supporter_user_id: string; supporter_organization_id: string | null; status: string }[]).catch((e: unknown) => { console.error('[api/admin/cases/[id]] offers:', e); return null })
  if (!choosable) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  const orgName = new Map((orgs.data ?? []).map((o) => [o.id as string, o.name as string]))
  const personName = new Map((profiles.data ?? []).map((p) => [p.user_id as string, p.real_name as string]))

  const withPhoto = new Set((profiles.data ?? []).filter((p) => p.photo_path).map((p) => p.user_id as string))

  const subject = c.subject_type as SubjectType
  const text = new Map(optionsFor(subject).map((o) => [o.id, o.text]))
  const intake = (c.intake_qna ?? {}) as { indicators?: string[]; indicator_source?: string; since?: string | null; wish?: string | null; proxy_display_name?: string }
  // 分類の記録(version 4、#133)。前の版(相談の時点の要約)の記録はモデル名だけ使う
  // addenda は書き足し(#193)を何回分合わせて分類し直したか(届けたときの分類にはない)
  const ai = c.ai_sdg_suggestion as { version?: number; kind?: string; urgent?: boolean; sensitive?: boolean; model?: string; generated_at?: string; addenda?: number } | null
  const classification = ai?.kind === 'CLASSIFICATION' ? { urgent: ai.urgent === true, sensitive: ai.sensitive === true, model: ai.model ?? null, generatedAt: ai.generated_at ?? null, addenda: typeof ai.addenda === 'number' ? ai.addenda : 0 } : null

  if (!(await logAdminCaseView(auth.appUser.id, { id: c.id as string, displayId: c.display_id as string }))) {
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({
    case: {
      id: c.id,
      displayId: c.display_id,
      // 相談者が退会した相談。やりとりは消してあり、残っている題・本文などを読めるのは運営だけ(本人が消すと選んだ相談と、今の規約に同意していなかった人の相談は、題と本文も空。#224)
      consulteeWithdrawnAt: c.consultee_withdrawn_at,
      title: c.title,
      status: c.status,
      subjectType: subject,
      subjectName: c.subject_organization_id ? orgName.get(c.subject_organization_id) ?? null : null,
      urgent: c.urgency === 'High',
      isMinor: c.is_minor,
      isSensitive: c.is_sensitive,
      sensitiveReasons: normalizeReasons(c.sensitive_reasons),
      areas: areaLabels(subject, intake.indicators ?? []),
      indicatorsBy: intake.indicator_source === 'AI' ? 'AI' : 'SELF',
      indicators: (indicators.data ?? []).map((i) => ({ code: i.indicator_code, text: text.get(i.indicator_code as string) ?? i.indicator_code, source: i.source, status: i.status, confidence: i.confidence, reason: i.reason })),
      classification,
      description: c.description_free,
      addenda: addenda.data ?? [],
      outcome: outcome.data,
      since: intake.since ?? null,
      wish: intake.wish ?? null,
      entryChannel: c.entry_channel,
      entryCode: c.entry_code,
      proxyName: c.proxy_organization_id ? orgName.get(c.proxy_organization_id) ?? null : null,
      consulteeName: (users.data ?? []).find((u) => u.id === consulteeId)?.display_name ?? null,
      // 本人がまだ引き継いでいない代理の相談。引き継ぎコードを発行できる(handover-code/route.ts)
      unhandedProxy: isUnhandedProxy(c) && !consulteeWithdrew(c) && (c.status === 'OPEN' || c.status === 'MATCHED'),
      proxyDisplayName: intake.proxy_display_name ?? null,
      locale: c.locale,
      country: c.region_country,
      regionName: (region.data?.name_local as string | undefined) ?? c.region_code,
      city: (municipality.data?.name as string | undefined) ?? null,
      createdAt: c.created_at,
      escalatedAt: c.escalated_at,
      supporterResolvedAt: c.supporter_resolved_at,
      resolvedAt: c.resolved_at,
      // 相談者が取り消した理由(#241)。返すのはこの API だけ
      cancelReason: c.cancel_reason,
      cancelNote: c.cancel_reason_note,
    },
    offers: offerRows.map((o) => ({
      id: o.id,
      kind: o.supporter_kind,
      name: o.supporter_kind === 'ORGANIZATION' ? orgName.get(o.supporter_organization_id as string) ?? '—' : personName.get(o.supporter_user_id as string) ?? '退会した人',
      status: o.status,
      hidden: !choosable.some((x) => x.id === o.id),
      acceptedOrder: o.accepted_order,
      createdAt: o.created_at,
      // 顔写真のある個人の支え手。運営は /api/admin/supporters/[userId]/photo で見て、不適切なら外せる(#178)
      photoUserId: o.supporter_kind === 'INDIVIDUAL' && withPhoto.has(o.supporter_user_id as string) ? o.supporter_user_id : null,
    })),
    referrals: (referrals.data ?? []).map((r) => {
      const e = r.directory_entries as unknown as { name: string; phone: string | null; kind: string; website_url: string | null; visibility: string; verification_status: string } | null
      const teller = (users.data ?? []).find((u) => u.id === r.handled_by_user_id)
      return { id: r.id, status: r.status, consentedAt: r.consented_at, toldAt: r.handled_at, toldBy: teller?.display_name ?? null, name: e?.name ?? '—', phone: e?.phone ?? null, website: e?.website_url ?? null, ...(e && entryNotes(e)) }
    }),
    // 会社を入れるために相談者に見せていない団体は、提案したものとして並べない
    suggestions: (suggestions.data ?? []).filter((r) => companies.data?.organizationIds?.includes(r.directory_entry_id as string) ?? true).map((r) => {
      const e = r.directory_entries as unknown as { name: string; phone: string | null; website_url: string | null } | null
      return { rank: r.rank as number, reason: (r.reason as string | null) ?? null, method: r.method as string, name: e?.name ?? '—', phone: e?.phone ?? null, website: e?.website_url ?? null }
    }),
    // 会社と関係のある相談にだけ付ける
    ...(companies.data ? { companies: { service: companies.data.service, chosenAt: companies.data.chosenAt, shown: companies.data.shown } } : {}),
  })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { data: c, error } = await supabaseAdmin.from('cases').select('id, display_id, is_sensitive, sensitive_reasons').eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const before = normalizeReasons(c.sensitive_reasons)
  const next = markSensitiveByAdmin(before)
  // 読んだときの扱いのままのときだけ書く。
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('cases')
    .update({ is_sensitive: next.isSensitive, sensitive_reasons: next.reasons })
    .eq('id', id)
    .eq('is_sensitive', c.is_sensitive)
    .select('id')
    .maybeSingle()
  if (updateError) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!updated) return NextResponse.json({ error: 'ほかの操作と重なりました。再読み込みしてください', code: 'CONFLICT' }, { status: 409 })
  await supabaseAdmin.from('audit_logs').insert({
    actor_user_id: auth.appUser.id,
    action: 'admin.case_sensitivity',
    target_table: 'cases',
    target_id: id,
    metadata: { display_id: c.display_id, before: { is_sensitive: c.is_sensitive, reasons: before }, after: next },
  })
  // 個人の支え手の申し出が選べなくなり、申し出のない相談になることがある。個人の支え手が主担当なら、ほかの支え手に移る
  after(() => Promise.all([escalateSoon([id]), sendLeadNoticesSoon()]))
  return NextResponse.json({ isSensitive: next.isSensitive, sensitiveReasons: next.reasons })
}
