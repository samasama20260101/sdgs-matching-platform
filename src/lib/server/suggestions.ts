import 'server-only'

// 相談に合う支援団体の提案(#138)を作って残し、読み出す。
// 届けた直後に応答のあと(after)で作り、画面を開いたときにまだ無ければその場で作る。毎日の処理も抜けを拾う。
// 候補の絞り込みと並べ方は src/lib/domain/suggestions.ts、AI のプロンプトは src/lib/ai/prompts/suggestOrganizations.ts。
// 候補は全国から、指標の重なりの多い順(DB の match_directory_by_indicators)と、相談文と団体の要約の意味の近い順
// (埋め込み、match_directory_by_embedding)で引いて合わせる(#148)。ほかの都道府県の団体は遠隔で相談を受けているものだけ。
// 相談文は maskPii で伏せ、fenceConsultation で囲んでから渡す(AGENTS.md)。AI は src/lib/ai/client.ts だけから呼ぶ。
import { generateEmbeddings, generateJson, isEmbeddingConfigured } from '@/lib/ai/client'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { caseBodyForAi, type SubjectType } from '@/lib/domain/intake'
import { localGovCategoriesFor, municipalityCodesOf, shortWardName } from '@/lib/domain/localGovWindows'
import {
  AI_CANDIDATE_LIMIT,
  NON_MUNICIPAL_PUBLIC_CATEGORIES,
  goalsOf,
  pickSuggestions,
  publicWindowDescription,
  rankCandidates,
  type RankedCandidate,
  type Suggestion,
  type SuggestCandidate,
  type SuggestCase,
} from '@/lib/domain/suggestions'
import { buildSuggestPrompt, parseSuggestPicks } from '@/lib/ai/prompts/suggestOrganizations'
import { AFTER_RESPONSE_AI_TIMEOUT_MS } from './caseAi'

const CANDIDATE_COLUMNS = 'id, kind, categories, name, prefecture_code, local_gov_code, service_scope, service_codes, accepts_consultation, claim_status, org_type, consult_indicators, sdgs_goals, consult_targets, consult_subjects, consult_channels, consult_summary'
// 指標の重なりで拾う候補の数と、意味の近さで拾う候補の数(決まりで並べ直す前)
const INDICATOR_FETCH_LIMIT = 60
const EMBEDDING_FETCH_LIMIT = 40
// 相談文の埋め込みを待つ長さ(届けた直後の after と画面を開いたときの両方で使う)
const EMBEDDING_TIMEOUT_MS = 8_000

type CandidateRow = {
  id: string
  kind: string
  categories: string[]
  name: string
  prefecture_code: string | null
  local_gov_code: string | null
  service_scope: string
  service_codes: string[]
  accepts_consultation: string
  claim_status: string
  org_type: string | null
  consult_indicators: string[]
  sdgs_goals: number[]
  consult_targets: string[]
  consult_subjects: string[]
  consult_channels: string[]
  consult_summary: string | null
}

type CaseRow = {
  id: string
  status: string
  subject_type: SubjectType
  region_country: string | null
  region_code: string | null
  intake_qna: { indicators?: string[]; since?: string | null; wish?: string | null } | null
  is_minor: boolean | null
  urgency: string | null
  description_free: string | null
  locale: string | null
  municipality_code: string | null
  suggestions_generated_at: string | null
}

function toCandidate(r: CandidateRow): SuggestCandidate {
  return {
    id: r.id,
    kind: r.kind,
    categories: r.categories ?? [],
    name: r.name,
    prefectureCode: r.prefecture_code,
    localGovCode: r.local_gov_code,
    serviceScope: r.service_scope,
    serviceCodes: r.service_codes ?? [],
    acceptsConsultation: r.accepts_consultation,
    claimStatus: r.claim_status,
    orgType: r.org_type,
    indicators: r.consult_indicators ?? [],
    sdgsGoals: r.sdgs_goals ?? [],
    targets: r.consult_targets ?? [],
    subjects: r.consult_subjects ?? [],
    channels: r.consult_channels ?? [],
    similarity: null,
  }
}

// 地域の公的な窓口の受け持ちの条件(#173): 相談者の都道府県の窓口と、相談者の市区町村(政令市の区は市も)の窓口。
// 決まり(servesHome)で同じ条件を見直すので、ここは引きすぎてもよい
function localGovFilter(regionCode: string, municipalityCodes: readonly string[]): string {
  const prefecture = `and(service_scope.eq.PREFECTURE,prefecture_code.eq.${regionCode})`
  const codes = municipalityCodes.filter((c) => /^\d{6}$/.test(c))
  if (codes.length === 0) return prefecture
  return `${prefecture},and(service_scope.eq.MUNICIPALITY,or(service_codes.ov.{${codes.join(',')}},local_gov_code.in.(${codes.join(',')})))`
}

// 地域の条件(全国・相談の都道府県)。都道府県で受けている団体は prefecture_code か service_codes に入っている
function regionFilter(regionCode: string | null): string {
  if (!regionCode || !/^JP-\d{2}$/.test(regionCode)) return 'service_scope.eq.NATIONWIDE'
  return `service_scope.eq.NATIONWIDE,prefecture_code.eq.${regionCode},service_codes.cs.{${regionCode}}`
}

// 相談文の埋め込み(伏せてから)。使えないときは null(指標の重なりだけで引く)
async function embedConsultation(body: string): Promise<{ vector: number[]; model: string } | null> {
  if (!isEmbeddingConfigured()) return null
  const result = await generateEmbeddings([maskPii(body)], { timeoutMs: EMBEDDING_TIMEOUT_MS })
  if (!result.ok || !result.vectors[0]) {
    if (!result.ok) console.error(`[suggestions] embedding unavailable (${result.code}); using indicators only`)
    return null
  }
  return { vector: result.vectors[0], model: result.model }
}

async function fetchCandidates(k: SuggestCase, body: string): Promise<{ rows: CandidateRow[]; similarity: Map<string, number> }> {
  const region = k.regionCode && /^JP-\d{2}$/.test(k.regionCode) ? k.regionCode : null
  const base = () => supabaseAdmin.from('directory_entries').select(CANDIDATE_COLUMNS).eq('visibility', 'PUBLIC').or(regionFilter(region))
  const goals = goalsOf(k.indicators)
  const embedding = (k.regionCountry ?? 'JP') === 'JP' ? await embedConsultation(body) : null
  // 地域の公的な窓口は個人と地域の相談で引く(#173・#193)。地域の相談には、地域の活動を受け持つ種類だけ
  const localGovCategories = localGovCategoriesFor(k.subject)
  const wantsLocalGov = localGovCategories.length > 0 && region !== null && (k.regionCountry ?? 'JP') === 'JP'
  const [byIndicators, byEmbedding, publics, hotlines, localGovs] = await Promise.all([
    // 指標・大項目が重なる民間の団体を、重なりの多い順に(全国から。ほかの都道府県は遠隔で受けている団体だけ)
    k.indicators.length > 0 && (k.regionCountry ?? 'JP') === 'JP'
      ? supabaseAdmin.rpc('match_directory_by_indicators', { p_indicators: k.indicators, p_goals: goals, p_region: region, p_limit: INDICATOR_FETCH_LIMIT })
      : Promise.resolve({ data: [], error: null }),
    // 相談文と団体の要約の意味が近い民間の団体を、近い順に
    embedding
      ? supabaseAdmin.rpc('match_directory_by_embedding', { p_embedding: JSON.stringify(embedding.vector), p_model: embedding.model, p_region: region, p_limit: EMBEDDING_FETCH_LIMIT })
      : Promise.resolve({ data: [], error: null }),
    // 自治体でない公的な窓口(事業者向けの全国の電話窓口を含む。同じ都道府県だけ)。民間の団体と一緒に AI に見せる
    base().in('kind', ['PUBLIC_WINDOW', 'NATIONAL_HOTLINE']).overlaps('categories', [...NON_MUNICIPAL_PUBLIC_CATEGORIES]).limit(50),
    // 緊急と判定した相談では、全国の電話窓口も AI に見せる
    k.urgent ? base().eq('kind', 'NATIONAL_HOTLINE').limit(50) : Promise.resolve({ data: [], error: null }),
    // 個人と地域の相談では、相談者の市区町村と都道府県の公的な窓口も AI に見せる(#173・#193)
    wantsLocalGov
      ? supabaseAdmin.from('directory_entries').select(CANDIDATE_COLUMNS).eq('visibility', 'PUBLIC').eq('kind', 'PUBLIC_WINDOW')
        .overlaps('categories', localGovCategories).or(localGovFilter(region, k.municipalityCodes ?? [])).limit(200)
      : Promise.resolve({ data: [], error: null }),
  ])
  const failed = [byIndicators, byEmbedding, publics, hotlines, localGovs].find((r) => r.error)
  if (failed?.error) throw failed.error
  const similarity = new Map(((byEmbedding.data ?? []) as { id: string; similarity: number }[]).map((r) => [r.id, r.similarity]))
  const orgIds = [...new Set([...((byIndicators.data ?? []) as { id: string }[]).map((r) => r.id), ...similarity.keys()])]
  const { data: orgRows, error: orgError } = orgIds.length > 0
    ? await supabaseAdmin.from('directory_entries').select(CANDIDATE_COLUMNS).in('id', orgIds)
    : { data: [], error: null }
  if (orgError) throw orgError
  return {
    rows: [...((orgRows ?? []) as CandidateRow[]), ...((publics.data ?? []) as CandidateRow[]), ...((hotlines.data ?? []) as CandidateRow[]), ...((localGovs.data ?? []) as CandidateRow[])],
    similarity,
  }
}

// AI に見せる団体の地域の書き方
function areaLabel(r: RankedCandidate, regionCode: string | null): string {
  if (r.tier === 'HOTLINE') return '全国の電話窓口'
  if (r.tier === 'LOCAL_GOV') return r.candidate.serviceScope === 'MUNICIPALITY' ? '相談者の市区町村の公的な窓口' : '相談者の都道府県の公的な窓口'
  if (r.candidate.serviceScope === 'NATIONWIDE') return '全国'
  if (regionCode && (r.candidate.prefectureCode === regionCode || r.candidate.serviceCodes.includes(regionCode))) return '相談と同じ都道府県'
  return 'ほかの都道府県(電話やオンラインなどで相談できる)'
}

// 相談の条件と本文から提案を選ぶ(DB は読むだけ)。相談を保存せずに提案の質を確かめるときもこれを呼ぶ
export async function computeSuggestions(k: SuggestCase, body: string, locale: string): Promise<{ picks: Suggestion[]; ranked: RankedCandidate[]; aiUsed: boolean }> {
  const { rows, similarity } = await fetchCandidates(k, body)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const ranked = rankCandidates(rows.map((r) => ({ ...toCandidate(r), similarity: similarity.get(r.id) ?? null })), k)

  let aiPicks: { id: string; reason: string | null }[] | null = null
  // 民間の団体の上位に、自治体でない公的な窓口(3 つまで)・地域の公的な窓口(種類ごとに 1 つ)・緊急の電話窓口(あれば全部)を足して AI に見せる。
  // 公的な窓口も AI が相談と見比べ、AI が選んだものだけを出す(#193。公的な窓口だけのときも AI を呼ぶ)
  const forAi = [
    ...ranked.filter((r) => r.tier === 'ORGANIZATION').slice(0, AI_CANDIDATE_LIMIT),
    ...ranked.filter((r) => r.tier === 'PUBLIC'),
    ...ranked.filter((r) => r.tier === 'LOCAL_GOV'),
    ...ranked.filter((r) => r.tier === 'HOTLINE'),
  ]
  if (forAi.length > 0) {
    const prompt = buildSuggestPrompt({
      subject: k.subject,
      fencedText: fenceConsultation(maskPii(body)),
      locale,
      isMinor: k.isMinor,
      candidates: forAi.map((r) => ({
        id: r.candidate.id,
        name: r.candidate.name,
        // 公的な窓口には団体の調べが無いので、窓口の種類の説明を渡す
        summary: byId.get(r.candidate.id)?.consult_summary ?? publicWindowDescription(r, k.subject),
        targets: r.candidate.targets,
        channels: r.candidate.channels,
        area: areaLabel(r, k.regionCode),
      })),
    })
    const result = await generateJson('consultation', prompt, { temperature: 0, maxOutputTokens: 2048, timeoutMs: AFTER_RESPONSE_AI_TIMEOUT_MS })
    if (result.ok) aiPicks = parseSuggestPicks(result.json, new Set(forAi.map((r) => r.candidate.id)))
    else console.error(`[suggestions] AI unavailable (${result.code}); using rule order`)
  }
  return { picks: pickSuggestions(ranked, aiPicks), ranked, aiUsed: aiPicks !== null }
}

// 相談者の市区町村のコードの並び(政令市の区なら区と市)と、政令市の区(自分の区とほかの区)。分からなければ空
export async function municipalityContextFor(code: string | null): Promise<Pick<SuggestCase, 'municipalityCodes' | 'wards'>> {
  if (!code) return { municipalityCodes: [] }
  const { data, error } = await supabaseAdmin.from('municipalities').select('code, name, kind, parent_code').eq('code', code).maybeSingle()
  if (error) throw error
  if (!data) return { municipalityCodes: [] }
  const parent = (data.parent_code as string | null) ?? null
  const city = data.kind === 'DESIGNATED_CITY' ? (data.code as string) : parent
  const municipalityCodes = municipalityCodesOf(data.code as string, parent)
  if (!city) return { municipalityCodes }
  const [{ data: cityRow, error: cityError }, { data: wardRows, error: wardError }] = await Promise.all([
    supabaseAdmin.from('municipalities').select('name').eq('code', city).maybeSingle(),
    supabaseAdmin.from('municipalities').select('code, name').eq('parent_code', city),
  ])
  if (cityError) throw cityError
  if (wardError) throw wardError
  const cityName = (cityRow?.name as string | undefined) ?? ''
  const wards = (wardRows ?? []).map((w) => ({ code: w.code as string, name: shortWardName(w.name as string, cityName) }))
  return { municipalityCodes, wards: { own: wards.find((w) => w.code === data.code) ?? null, others: wards.filter((w) => w.code !== data.code) } }
}

// 提案を作って残す。作った(0 件を含む)なら true、ほかの処理が先に作っていた・対象外なら false
export async function generateSuggestions(caseId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('cases')
    .select('id, status, subject_type, region_country, region_code, municipality_code, intake_qna, is_minor, urgency, description_free, locale, suggestions_generated_at')
    .eq('id', caseId)
    .single()
  if (error) throw error
  const c = data as CaseRow
  if (c.suggestions_generated_at || c.status !== 'OPEN') return false

  const { picks } = await computeSuggestions(
    { subject: c.subject_type, regionCountry: c.region_country, regionCode: c.region_code, ...(await municipalityContextFor(c.municipality_code)), indicators: c.intake_qna?.indicators ?? [], isMinor: c.is_minor === true, urgent: c.urgency === 'High' },
    caseBodyForAi({ description: c.description_free ?? '', since: c.intake_qna?.since, wish: c.intake_qna?.wish }),
    c.locale ?? 'ja',
  )

  // 先に作り終えた印を付けた処理だけが書き込む(届けた直後の after と画面を開いたときが重なっても二重にしない)
  const { data: claimed, error: claimError } = await supabaseAdmin
    .from('cases')
    .update({ suggestions_generated_at: new Date().toISOString() })
    .eq('id', caseId)
    .is('suggestions_generated_at', null)
    .select('id')
    .maybeSingle()
  if (claimError) throw claimError
  if (!claimed) return false
  if (picks.length > 0) {
    const { error: insertError } = await supabaseAdmin.from('case_suggestions').insert(
      picks.map((p) => ({ case_id: caseId, directory_entry_id: p.id, rank: p.rank, reason: p.reason, method: p.method })),
    )
    if (insertError) throw insertError
  }
  return true
}

// 提案が 0 件だった受付中の相談を作り直す(掲載台帳の団体はあとから増えるため)。作り直したら true。
// 前に作ってから minAgeMs 経ったものだけ。0 件でなければ何もしない
export async function regenerateEmptySuggestions(caseId: string, minAgeMs: number): Promise<boolean> {
  const { count, error } = await supabaseAdmin.from('case_suggestions').select('case_id', { count: 'exact', head: true }).eq('case_id', caseId)
  if (error) throw error
  if ((count ?? 0) > 0) return false
  const { data: reset, error: resetError } = await supabaseAdmin
    .from('cases')
    .update({ suggestions_generated_at: null })
    .eq('id', caseId)
    .eq('status', 'OPEN')
    .lt('suggestions_generated_at', new Date(Date.now() - minAgeMs).toISOString())
    .select('id')
    .maybeSingle()
  if (resetError) throw resetError
  if (!reset) return false
  return generateSuggestions(caseId)
}

export type SavedSuggestion = {
  rank: number
  reason: string | null
  method: string
  entry: {
    id: string
    kind: string
    name: string
    phone: string | null
    website_url: string | null
    hours_text: string | null
    consult_summary: string | null
    consult_channels: string[]
    verification_status: string
    claim_status: string
    attribution: string | null
    source_url: string
    service_scope: string
    service_codes: string[]
    prefecture_code: string | null
  } | null
}

export async function loadSuggestions(caseId: string): Promise<SavedSuggestion[]> {
  const { data, error } = await supabaseAdmin
    .from('case_suggestions')
    .select('rank, reason, method, entry:directory_entries(id, kind, name, phone, website_url, hours_text, consult_summary, consult_channels, verification_status, claim_status, attribution, source_url, service_scope, service_codes, prefecture_code)')
    .eq('case_id', caseId)
    .order('rank', { ascending: true })
  if (error) throw error
  // 型の上では埋め込みが並びになるが、多対一なので実際は 1 行(どちらでも読めるようにする)
  return (data ?? []).map((r): SavedSuggestion => ({
    rank: r.rank,
    reason: r.reason ?? null,
    method: r.method,
    entry: (Array.isArray(r.entry) ? r.entry[0] : r.entry) ?? null,
  }))
}
