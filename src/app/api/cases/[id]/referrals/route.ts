// 相談に合う支援団体の提案(#138、盤 13 の置き換え)。
// GET: 提案した支援団体(3 つまで。緊急と判定した相談では全国の電話窓口が入ることがある) / POST: 「運営から伝えてもらう」を選ぶ
// 運営の担当者が支援団体の受付(電話や問い合わせフォーム)から伝える。自動のメールにはしない(2026-11-19 定例)
// 会社に頼めば片付く相談では、支援団体のあとに会社を添える(#207。COMPANY_LISTINGS_ENABLED が true の環境だけ。会社は「運営から伝えてもらう」の対象にしない)
// 提案が 0 件のときは、分野を問わない窓口(提案ではない。「運営から伝えてもらう」は出さない)と、書き足せるかも返す(#193)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { areaNoteFor, channelsForCard } from '@/lib/domain/suggestions'
import { ADDENDUM_MAX_CHARS, addendumBlocker, suggestionsPending } from '@/lib/domain/caseAddenda'
import { generalWindowMessageKey } from '@/lib/domain/generalWindows'
import { generateSuggestions, loadGeneralWindow, loadSuggestions, type SavedSuggestion } from '@/lib/server/suggestions'
import { loadAddenda } from '@/lib/server/caseAddenda'
import { notifyOps } from '@/lib/server/opsNotify'
import { companyListingsEnabled } from '@/lib/companyListingsEnabled'
import { NATIONWIDE } from '@/lib/domain/companyServices'
import { placeCompanies } from '@/lib/domain/companySuggestion'
import { companiesForCase, type CompanyListing } from '@/lib/server/companyListings'

// 届けた直後・書き足した直後は応答のあとの処理が提案を作っているので、この間は画面に待ってもらう(その場で二重に AI を呼ばない)
const PENDING_WINDOW_MS = 45_000

type RegionName = { name_local: string; name_en: string }

function presentSuggestion(s: Pick<SavedSuggestion, 'reason'>, e: NonNullable<SavedSuggestion['entry']>, locale: string, regionCode: string | null, regionNames: Map<string, RegionName>) {
  // 相談者と違う都道府県の団体は所在を出し、来所・訪問の手段は出さない(#148)
  const area = areaNoteFor({ serviceScope: e.service_scope, serviceCodes: e.service_codes ?? [], prefectureCode: e.prefecture_code }, regionCode)
  const prefecture = area?.kind === 'OTHER_PREFECTURE' && area.code ? regionNames.get(area.code) : undefined
  // 電話番号は、出典で照合が取れたものだけ出す(決めてほしいこと 7)
  const phoneOk = e.verification_status === 'SOURCE_OFFICIAL' || e.verification_status === 'VERIFIED'
  return {
    id: e.id,
    kind: e.kind,
    name: e.name,
    // 理由は相談者の言語で AI が書く。AI が使えなかったときは、日本語の画面にだけ調べた要約を出す
    reason: s.reason ?? (locale === 'ja' ? e.consult_summary : null),
    channels: channelsForCard(e.consult_channels ?? [], area?.kind === 'OTHER_PREFECTURE'),
    area: area?.kind === 'NATIONWIDE' ? { kind: 'NATIONWIDE' as const } : area ? { kind: 'OTHER_PREFECTURE' as const, name: prefecture ? (locale === 'ja' ? prefecture.name_local : prefecture.name_en) : null } : null,
    phone: phoneOk ? e.phone : null,
    website: e.website_url,
    hours: e.hours_text,
    unregistered: e.claim_status !== 'CLAIMED',
    canShare: e.kind !== 'NATIONAL_HOTLINE',
    attribution: e.attribution,
    sourceUrl: e.source_url,
  }
}

// 相談に添える会社と、会社を入れるために出さない団体。会社を読めなくても、団体の提案はそのまま出す
async function withCompanies(c: Parameters<typeof companiesForCase>[0], saved: SavedSuggestion[]): Promise<{ saved: SavedSuggestion[]; companies: CompanyListing[] }> {
  if (!companyListingsEnabled()) return { saved, companies: [] }
  try {
    const ordered = await companiesForCase(c)
    if (ordered.length === 0) return { saved, companies: [] }
    const { data: asked, error } = await supabaseAdmin.from('case_referrals').select('directory_entry_id').eq('case_id', c.id).neq('status', 'WITHDRAWN')
    if (error) throw error
    const entries = saved.flatMap((s) => (s.entry ? [{ id: s.entry.id, s }] : []))
    const placed = placeCompanies(entries, new Set((asked ?? []).map((r) => r.directory_entry_id as string)), ordered)
    return { saved: placed.organizations.map((o) => o.s), companies: placed.companies }
  } catch (e) {
    console.error('[api/referrals] companies:', e)
    return { saved, companies: [] }
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access || access.role !== 'CONSULTEE') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const c = access.caseRow
  if (c.status !== 'OPEN') return NextResponse.json({ pending: false, suggestions: [], general: null, addendum: null })

  const [{ data: meta, error: metaError }, addenda] = await Promise.all([
    supabaseAdmin.from('cases').select('suggestions_generated_at').eq('id', id).single(),
    loadAddenda(id).catch((e) => {
      console.error('[api/referrals] addenda:', e)
      return null
    }),
  ])
  if (metaError || !addenda) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  let generated = Boolean(meta.suggestions_generated_at)
  if (!generated) {
    const lastAddendumAt = addenda.length > 0 ? addenda[addenda.length - 1].createdAt : null
    if (suggestionsPending({ generatedAt: meta.suggestions_generated_at, createdAt: c.created_at, lastAddendumAt, now: Date.now(), windowMs: PENDING_WINDOW_MS })) {
      return NextResponse.json({ pending: true, suggestions: [], general: null, addendum: null })
    }
    // 応答のあとの処理が落ちた(作り終えた印がないまま間を過ぎた)ので、その場で作る。ほかの処理が先に作っていれば作り終えている
    await generateSuggestions(id).catch((e) => console.error('[api/referrals] generate:', e))
    const { data: regenerated } = await supabaseAdmin.from('cases').select('suggestions_generated_at').eq('id', id).single()
    generated = Boolean(regenerated?.suggestions_generated_at)
  }
  const saved = await loadSuggestions(id).catch((e) => {
    console.error('[api/referrals] load:', e)
    return [] as SavedSuggestion[]
  })
  const locale = c.locale ?? 'ja'
  // 提案が 0 件のときだけ、分野を問わない窓口を 1 つ選ぶ(選べなければ出さない)
  const general = saved.length === 0
    ? await loadGeneralWindow(c).catch((e) => {
        console.error('[api/referrals] general window:', e)
        return null
      })
    : null
  // 都道府県の名前は 2 回に分けて取る(AGENTS.md: regions は JOIN しない)
  const entries = [...saved.flatMap((s) => (s.entry ? [s.entry] : [])), ...(general ? [general.entry] : [])]
  const { saved: shown, companies } = await withCompanies(c, saved)
  const codes = [...new Set([...entries.flatMap((e) => (e.prefecture_code ? [e.prefecture_code] : [])), ...companies.map((x) => x.area_code).filter((code) => code !== NATIONWIDE)])]
  const { data: regionRows } = codes.length > 0 ? await supabaseAdmin.from('regions').select('code, name_local, name_en').in('code', codes) : { data: [] }
  const regionNames = new Map(((regionRows ?? []) as (RegionName & { code: string })[]).map((r) => [r.code, r]))
  const blocker = addendumBlocker({ canDecide: access.canDecide, status: c.status, suggestionsGenerated: generated, suggestionCount: saved.length, addendumCount: addenda.length })
  return NextResponse.json({
    pending: false,
    suggestions: shown.flatMap((s) => (s.entry ? [presentSuggestion(s, s.entry, locale, c.region_code, regionNames)] : [])),
    // 分野を問わない窓口は提案ではないので、「運営から伝えてもらう」を出さない。説明は窓口の種類ごとの文言(理由は AI が書いていない)
    general: general
      ? { ...presentSuggestion({ reason: null }, general.entry, locale, c.region_code, regionNames), reason: null, canShare: false, descriptionKey: generalWindowMessageKey(c.subject_type, general.type) }
      : null,
    // 提案が 0 件のときに書き足せるか(#193)。書き足せない理由(上限・相談を決められる人でない)なら allowed: false
    addendum: saved.length === 0 ? { allowed: blocker === null, maxChars: ADDENDUM_MAX_CHARS } : null,
    // 会社を出すときだけ付ける。registryDate は、会社名の照合に使った国税庁のデータの日付(出典の表記に使う)
    ...(companies.length > 0
      ? {
        companies: companies.map((x) => {
          const prefecture = regionNames.get(x.area_code)
          return { id: x.id, name: x.name, website: x.website_url, area: x.area_code === NATIONWIDE ? { kind: 'NATIONWIDE' as const } : { kind: 'PREFECTURE' as const, name: prefecture ? (locale === 'ja' ? prefecture.name_local : prefecture.name_en) : null } }
        }),
        registryDate: companies.map((x) => x.registry_date).sort()[0],
      }
      : {}),
  })
}

const postSchema = z.object({ entryId: z.string().uuid() })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = postSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access || access.role !== 'CONSULTEE' || !access.canDecide) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!['OPEN', 'MATCHED'].includes(access.caseRow.status)) return NextResponse.json({ error: '受付が終わっています', code: 'NOT_ACTIVE' }, { status: 409 })

  const { data: entry } = await supabaseAdmin.from('directory_entries').select('id, visibility, name, phone').eq('id', parsed.data.entryId).maybeSingle()
  if (!entry || entry.visibility !== 'PUBLIC') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const saving = Promise.resolve(supabaseAdmin.from('case_referrals').upsert(
    { case_id: id, directory_entry_id: parsed.data.entryId, status: 'CONSENTED', consented_at: new Date().toISOString() },
    // もう選んである団体は書き替えない(押し直しで、運営が「伝えた」とした記録を消さず、知らせも 2 度送らない)
    { onConflict: 'case_id,directory_entry_id', ignoreDuplicates: true },
  ).select('id').maybeSingle())
  // 応答を待たせない。保存を待つ前に after に渡す(保存のあいだに端末との接続が切れても、同意を受けたことが運営に届く)
  after(saving.then(
    ({ data }) => (data ? notifyOps({ kind: 'REFERRAL_CONSENT', displayId: access.caseRow.display_id, caseId: id, entryName: entry.name as string, entryPhone: (entry.phone as string | null) ?? null }) : undefined),
    // 保存できなかったことは、下で扱う
    () => undefined,
  ))
  const { data: saved, error } = await saving
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!saved) {
    const { data: before, error: beforeError } = await supabaseAdmin.from('case_referrals').select('id').eq('case_id', id).eq('directory_entry_id', parsed.data.entryId).neq('status', 'WITHDRAWN').maybeSingle()
    if (beforeError) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    // 同時に退会していると、DB が行を入れない(migrations/v2_29)。運営に「伝えてよい」と知らせない
    if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
