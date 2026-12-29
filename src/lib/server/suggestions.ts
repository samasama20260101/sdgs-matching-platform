import 'server-only'

// 相談に合う支援団体の提案(#138)を作って残し、読み出す。
// 届けた直後に応答のあと(after)で作り、画面を開いたときにまだ無ければその場で作る。毎日の処理も抜け(作り終えていない相談)を拾う。
// 0 件だった相談を作り直すのは、相談者が書き足したときだけ(#193。書き足しの API が作り終えた印を外して after で作る)。
// 毎日の処理で 0 件の相談を作り直すこと(#143)は 2026-12-09 にやめた(岡本さん)。
// 提案が 0 件のときに出す分野を問わない窓口(loadGeneralWindow)は提案ではないので残さず、画面を開いたときに選ぶ。
// 候補の絞り込みと並べ方は src/lib/domain/suggestions.ts、AI のプロンプトは src/lib/ai/prompts/suggestOrganizations.ts。
// 候補は全国から、指標の重なりの多い順(DB の match_directory_by_indicators)と、相談文と団体の要約の意味の近い順
// (埋め込み、match_directory_by_embedding)で引いて合わせる(#148)。ほかの都道府県の団体は遠隔で相談を受けているものだけ。
// 相談文は maskPii で伏せ、fenceConsultation で囲んでから渡す(AGENTS.md)。AI は src/lib/ai/client.ts だけから呼ぶ。
import { generateEmbeddings, generateJson, isEmbeddingConfigured } from '@/lib/ai/client'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { caseBodyForAi, type SubjectType } from '@/lib/domain/intake'
import { pickGeneralWindow, generalWindowRule, type GeneralWindowRule } from '@/lib/domain/generalWindows'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { loadAddenda } from './caseAddenda'
import { localGovCategoriesFor, municipalityCodesOf, shortWardName } from '@/lib/domain/localGovWindows'
import {
  aiSummary,
  CHILD_GUIDANCE_HOTLINE_CATEGORY,
  NON_MUNICIPAL_PUBLIC_CATEGORIES,
  aiAreaLabel,
  candidatesForAi,
  goalsOf,
  pickSuggestions,
  rankCandidates,
  type RankedCandidate,
  type Suggestion,
  type SuggestCandidate,
  type SuggestCase,
} from '@/lib/domain/suggestions'
import { askSuggestPicks } from '@/lib/ai/askSuggestPicks'
import { SUGGEST_SCHEMA, buildSuggestPrompt } from '@/lib/ai/prompts/suggestOrganizations'
import { companyListingsEnabled } from '@/lib/companyListingsEnabled'
import { AFTER_RESPONSE_AI_TIMEOUT_MS } from './caseAi'
import { chooseCompanyService, saveCompanyNeed } from './companyListings'

const CANDIDATE_COLUMNS = 'id, kind, categories, name, prefecture_code, local_gov_code, service_scope, service_codes, accepts_consultation, claim_status, org_type, consult_indicators, sdgs_goals, consult_targets, consult_subjects, consult_channels, consult_summary'
// 指標の重なりで拾う候補の数と、意味の近さで拾う候補の数(決まりで並べ直す前)
const INDICATOR_FETCH_LIMIT = 60
const EMBEDDING_FETCH_LIMIT = 40
// 相談文の埋め込みを待つ長さ(届けた直後の after と画面を開いたときの両方で使う)
const EMBEDDING_TIMEOUT_MS = 8_000
// 地域の公的な窓口を引く上限。決まり(pickLocalGovWindows)で種類ごとに 1 つにする前の行の数で、並びを付けずに引くので、
// 足りないと種類が抜け落ちる(福岡市の個人の相談で 226 行あり、200 で切れていた。#193)
const LOCAL_GOV_FETCH_LIMIT = 1000
// 提案の出力の上限(考える分を含む)。12-23 の試験で Sonnet の medium は平均 700・最大 1,100、Haiku の medium は平均 1,450(最大 6 つと理由)
const SUGGEST_MAX_TOKENS = 4096
// 提案だけ考える量を上げる(ほかの用途は環境変数の low)。low は考えるのを飛ばすことがあり、合わない団体を選ぶ率が上がる(#193)。
// 応答のあとに作るので、届ける人は待たない。
// 系統も提案だけ替えている(AI_ANTHROPIC_SUGGEST_MODEL_FAMILY = sonnet。#193、2026-12-23 岡本さん)。初めて見る地域の相談 30 件を 3 回ずつ測り、
// 2 つの判定役がどちらも合わないとした提案は haiku 20%・sonnet 10%、3 つ出た割合は 70%・72%、時間の中央は 7.4 秒・5.7 秒(sonnet の最大 9.3 秒)
const SUGGEST_EFFORT = 'medium'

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
  is_sensitive: boolean | null
  owner_user_id: string | null
  proxy_organization_id: string | null
  urgency: string | null
  description_free: string | null
  locale: string | null
  municipality_code: string | null
  suggestions_generated_at: string | null
  consultee_withdrawn_at: string | null
  ai_sdg_suggestion: unknown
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
// 決まり(servesHome)で同じ条件を見直すので、ここは引きすぎてもよい。
// 都道府県の窓口は prefecture_code か service_codes で見る(servesHome と同じ)。地方運輸局は複数の都道府県を受け持ち、
// prefecture_code が空で service_codes に都道府県が並ぶので、prefecture_code だけで引くと落ちる(#193)
function localGovFilter(regionCode: string, municipalityCodes: readonly string[]): string {
  const prefecture = prefectureFilter(regionCode)
  const municipal = municipalityFilter(municipalityCodes)
  return municipal ? `${prefecture},${municipal}` : prefecture
}

// 相談者の都道府県を受け持つ都道府県の窓口の条件(分野を問わない窓口と同じ)
function prefectureFilter(regionCode: string): string {
  return `and(service_scope.eq.PREFECTURE,or(prefecture_code.eq.${regionCode},service_codes.cs.{${regionCode}}))`
}

// 相談者の市区町村(政令市の区は市も)を受け持つ市区町村の窓口の条件。コードが無ければ null
function municipalityFilter(municipalityCodes: readonly string[]): string | null {
  const codes = municipalityCodes.filter((c) => /^\d{6}$/.test(c))
  if (codes.length === 0) return null
  return `and(service_scope.eq.MUNICIPALITY,or(service_codes.ov.{${codes.join(',')}},local_gov_code.in.(${codes.join(',')})))`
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
  // 地域の公的な窓口は個人・地域・会社の相談で引く(#173・#193)。種類は相談の主体ごとに localGovWindows.ts が決める
  // (地域の相談には地域の活動を受け持つ種類だけ、会社の相談には商工会議所・商工会・市民活動の支援センターだけ)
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
    // 自治体でない公的な窓口(その種類の全国の電話窓口を含む。全国と同じ都道府県だけ)。民間の団体と一緒に AI に見せる。
    // 児童相談所の全国の番号も引く(受け持ちの児童相談所を決められない相談で使う。決まりは suggestions.ts の knownChildGuidanceIds)
    base().in('kind', ['PUBLIC_WINDOW', 'NATIONAL_HOTLINE']).overlaps('categories', [...NON_MUNICIPAL_PUBLIC_CATEGORIES, CHILD_GUIDANCE_HOTLINE_CATEGORY]).limit(50),
    // 緊急と判定した相談では、全国の電話窓口も AI に見せる
    k.urgent ? base().eq('kind', 'NATIONAL_HOTLINE').limit(50) : Promise.resolve({ data: [], error: null }),
    // 相談者の市区町村と都道府県の公的な窓口も AI に見せる(#173・#193)。政令市はほかの区の窓口も引く:
    // 市に 1 つだけの窓口かを数えるため(soleCityWindowIds)。ほかの区の窓口そのものは決まりが外す
    wantsLocalGov
      ? supabaseAdmin.from('directory_entries').select(CANDIDATE_COLUMNS).eq('visibility', 'PUBLIC').eq('kind', 'PUBLIC_WINDOW')
        .overlaps('categories', localGovCategories).or(localGovFilter(region, [...(k.municipalityCodes ?? []), ...(k.wards?.others ?? []).map((w) => w.code)])).limit(LOCAL_GOV_FETCH_LIMIT)
      : Promise.resolve({ data: [], error: null }),
  ])
  const failed = [byIndicators, publics, hotlines, localGovs].find((r) => r.error)
  if (failed?.error) throw failed.error
  // 意味の近さで引けなかったとき(列の次元と埋め込みのモデルが合っていない移行の前後など)は、
  // 埋め込みを作れなかったときと同じく指標の重なりだけで引く(#198 の 5)
  if (byEmbedding.error) console.error(`[suggestions] embedding search failed (${byEmbedding.error.code ?? ''} ${byEmbedding.error.message}); using indicators only`)
  const similarity = new Map(((byEmbedding.error ? [] : byEmbedding.data ?? []) as { id: string; similarity: number }[]).map((r) => [r.id, r.similarity]))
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

// 相談の条件と本文から提案を選ぶ(DB は読むだけ)。相談を保存せずに提案の質を確かめるときもこれを呼ぶ
export async function computeSuggestions(k: SuggestCase, body: string, locale: string): Promise<{ picks: Suggestion[]; ranked: RankedCandidate[]; aiUsed: boolean }> {
  const { rows, similarity } = await fetchCandidates(k, body)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const ranked = rankCandidates(rows.map((r) => ({ ...toCandidate(r), similarity: similarity.get(r.id) ?? null })), k)

  let aiPicks: { id: string; reason: string | null }[] | null = null
  // 民間の団体の上位に、公的な窓口(自治体でない窓口と地域の公的な窓口は種類ごとに 1 つ)・緊急の電話窓口(あれば全部)を足して AI に見せる
  const forAi: RankedCandidate[] = candidatesForAi(ranked)
  if (forAi.length > 0) {
    const prompt = buildSuggestPrompt({
      subject: k.subject,
      fencedText: fenceConsultation(maskPii(body)),
      locale,
      isMinor: k.isMinor,
      candidates: forAi.map((r) => ({
        name: r.candidate.name,
        summary: aiSummary(r, byId.get(r.candidate.id)?.consult_summary, k.subject),
        targets: r.candidate.targets,
        channels: r.candidate.channels,
        area: aiAreaLabel(r, k.regionCode),
      })),
    })
    aiPicks = await askSuggestPicks(
      (timeoutMs) => generateJson('suggest', prompt, { schema: SUGGEST_SCHEMA, maxTokens: SUGGEST_MAX_TOKENS, effort: SUGGEST_EFFORT, timeoutMs }),
      forAi.map((r) => r.candidate.id),
      AFTER_RESPONSE_AI_TIMEOUT_MS,
    )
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
    .select('id, status, subject_type, owner_user_id, proxy_organization_id, region_country, region_code, municipality_code, intake_qna, is_minor, is_sensitive, urgency, description_free, locale, suggestions_generated_at, consultee_withdrawn_at, ai_sdg_suggestion')
    .eq('id', caseId)
    .single()
  if (error) throw error
  const c = data as CaseRow
  // 相談者が退会した相談は、中身が残っていても AI に送らない(#224)
  if (c.suggestions_generated_at || c.status !== 'OPEN' || consulteeWithdrew(c)) return false

  // 書き足し(#193)も合わせて AI に見せる
  const startedAt = Date.now()
  const [context, addenda] = await Promise.all([municipalityContextFor(c.municipality_code), loadAddenda(caseId)])
  const body = caseBodyForAi({ description: c.description_free ?? '', since: c.intake_qna?.since, wish: c.intake_qna?.wish, addenda: addenda.map((a) => a.body) })
  const withCompanies = companyListingsEnabled()
  // この相談文を読んだとき。DB の時計とずれても、いま読んだ書き足しより前にはしない
  const readAt = new Date(Math.max(startedAt, ...addenda.map((a) => Date.parse(a.createdAt))))
  const [{ picks }, service] = await Promise.all([
    computeSuggestions(
      { subject: c.subject_type, regionCountry: c.region_country, regionCode: c.region_code, ...context, indicators: c.intake_qna?.indicators ?? [], isMinor: c.is_minor === true, urgent: c.urgency === 'High' },
      body,
      c.locale ?? 'ja',
    ),
    // 会社に頼めば片付く相談なら、その種類(#207)。会社を出さない相談では AI を呼ばない。選べなくても、支援団体の提案は止めない
    withCompanies ? chooseCompanyService(c, addenda.map((a) => a.body)).catch((e) => { console.error('[suggestions] company service:', e); return null }) : null,
  ])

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
  // 種類は団体のあとに残す(先に残すと、団体がまだ無いあいだに画面を開いた人に、会社だけが出る)。残せなくても、団体の提案は残る
  if (withCompanies) await saveCompanyNeed(caseId, service, readAt).catch((e) => console.error('[suggestions] company need:', e))
  return true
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

// 分野を問わない窓口(#193)を引く列。札は提案の札と同じ形なので、SavedSuggestion['entry'] の列に種類と団体コードを足す
const GENERAL_WINDOW_COLUMNS = 'id, kind, categories, name, local_gov_code, phone, website_url, hours_text, consult_summary, consult_channels, verification_status, claim_status, attribution, source_url, service_scope, service_codes, prefecture_code'
// 引く行の上限。決まり(pickGeneralWindow)で 1 つに絞る前の行の数。1 つの市区町村の福祉の総合相談窓口と社会福祉協議会は
// 政令市の区の窓口を合わせても数十行、よろず支援拠点は都道府県ごとに 1〜数行
const GENERAL_WINDOW_FETCH_LIMIT = 200

export type GeneralWindowEntry = NonNullable<SavedSuggestion['entry']> & { categories: string[]; local_gov_code: string | null }

// 提案が 0 件の相談に出す分野を問わない窓口(#193)を 1 つ選ぶ(DB は読むだけ)。出さない相談・合う窓口が無いときは null。
// type は窓口の種類(札の説明の文言を選ぶ)
export async function loadGeneralWindow(c: { subject_type: SubjectType; region_country: string | null; region_code: string | null; municipality_code: string | null }): Promise<{ entry: GeneralWindowEntry; type: string } | null> {
  const k = { subject: c.subject_type, regionCountry: c.region_country, regionCode: c.region_code, ...(await municipalityContextFor(c.municipality_code)) }
  const rule = generalWindowRule(k)
  if (!rule || !k.regionCode) return null
  const filter = generalWindowFilter(rule, k.regionCode, k.municipalityCodes ?? [])
  if (!filter) return null
  const { data, error } = await supabaseAdmin
    .from('directory_entries')
    .select(GENERAL_WINDOW_COLUMNS)
    .eq('visibility', 'PUBLIC')
    .eq('kind', 'PUBLIC_WINDOW')
    .overlaps('categories', [...rule.categories])
    .or(filter)
    .limit(GENERAL_WINDOW_FETCH_LIMIT)
  if (error) throw error
  const rows = (data ?? []) as GeneralWindowEntry[]
  const picked = pickGeneralWindow(
    rows.map((r) => ({ id: r.id, kind: r.kind, categories: r.categories ?? [], name: r.name, prefectureCode: r.prefecture_code, localGovCode: r.local_gov_code, serviceScope: r.service_scope, serviceCodes: r.service_codes ?? [] })),
    k,
  )
  const entry = picked ? rows.find((r) => r.id === picked.candidate.id) : undefined
  return picked && entry ? { entry, type: picked.type } : null
}

// 分野を問わない窓口の受け持ちの条件(決まり pickGeneralWindow で同じ条件を見直すので、ここは引きすぎてもよい)
function generalWindowFilter(rule: GeneralWindowRule, regionCode: string, municipalityCodes: readonly string[]): string | null {
  if (rule.scope === 'MUNICIPALITY') return municipalityFilter(municipalityCodes)
  return prefectureFilter(regionCode)
}
