import 'server-only'

// 相談の提案に添える会社(#207)。相談が来てから探すことはせず、AI が会社の公開サイトを調べて先に作った一覧(DB の company_listings)を引くだけ。
// 種類を選ぶ AI に渡すのは、伏せて囲んだ相談文だけで、会社の側には何も渡さない。決まりは src/lib/domain/companySuggestion.ts。
// どの関数も、呼ぶ側が companyListingsEnabled を見てから呼ぶ(無い環境では、AI も DB も呼ばない)
import { generateJson } from '@/lib/ai/client'
import { COMPANY_SERVICE_SCHEMA, buildCompanyServicePrompt, parseCompanyService } from '@/lib/ai/prompts/chooseCompanyService'
import { fenceConsultation } from '@/lib/aiSafety'
import { NATIONWIDE, type CompanyServiceKey } from '@/lib/domain/companyServices'
import { companyEligible, orderCompanies, placeCompanies, type CaseIndicator, type CompanyCase } from '@/lib/domain/companySuggestion'
import { caseBodyForAi, type SubjectType } from '@/lib/domain/intake'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { loadAddenda } from './caseAddenda'

// 支援団体の提案(埋め込み 8 秒 + AI 20 秒)と並べて呼ぶ。提案づくりを遅らせず、Workers の 30 秒の打ち切りにも収まる長さ
const CHOOSE_TIMEOUT_MS = 10_000
// 出力の上限(考える分を含む。答えは事情と種類の key だけ)
const CHOOSE_MAX_TOKENS = 2048

// 相談に付いている指標の記録。運営が指標の仕分けで足した・外したものも、会社を出してよいかの判定に入れる
async function loadIndicators(caseId: string): Promise<CaseIndicator[]> {
  const { data, error } = await supabaseAdmin.from('case_indicators').select('indicator_code, status').eq('case_id', caseId)
  if (error) throw error
  return (data ?? []) as CaseIndicator[]
}

// 相談に要るサービスの種類。会社を出さない相談では AI を呼ばない。要らない・AI が使えない・壊れた答えは null(会社を出さない)
export async function chooseCompanyService(c: CompanyCase & { id: string }, addenda: readonly string[]): Promise<CompanyServiceKey | null> {
  if (!companyEligible(c, await loadIndicators(c.id), addenda)) return null
  const body = caseBodyForAi({ description: c.description_free, since: c.intake_qna?.since, wish: c.intake_qna?.wish, addenda })
  const prompt = buildCompanyServicePrompt({ subject: c.subject_type as SubjectType, fencedText: fenceConsultation(maskPii(body)) })
  const result = await generateJson('company_need', prompt, { schema: COMPANY_SERVICE_SCHEMA, maxTokens: CHOOSE_MAX_TOKENS, timeoutMs: CHOOSE_TIMEOUT_MS })
  return result.ok ? parseCompanyService(result.json) : null
}

// 選んだ種類を残す。書き足しで選び直して要らなくなったときは、前に選んだ種類を消す。
// readAt は AI に見せる相談文を読んだときで、選んだ時刻として残す: これよりあとの書き足しは、AI がまだ見ていない(placeSuggestions)
export async function saveCompanyNeed(caseId: string, service: CompanyServiceKey | null, readAt: Date): Promise<void> {
  const { error } = service
    ? await supabaseAdmin.from('case_company_needs').upsert({ case_id: caseId, service_key: service, chosen_at: readAt.toISOString() }, { onConflict: 'case_id' })
    : await supabaseAdmin.from('case_company_needs').delete().eq('case_id', caseId)
  if (error) throw error
}

export type CompanyListing = { id: string; name: string; area_code: string; corporate_number: string; website_url: string; registry_date: string }

const COMPANY_CASE_COLUMNS = 'id, status, subject_type, owner_user_id, proxy_organization_id, region_country, region_code, urgency, is_sensitive, is_minor, consultee_withdrawn_at, description_free, intake_qna, ai_sdg_suggestion'

// この種類の会社を、出す順に返す。種類を選んだあとに一覧へ足された会社は出さない(もう見せた団体を、あとから会社に替えないため)
async function companiesFor(c: { id: string; region_code: string | null }, need: { service_key: string; chosen_at: string }): Promise<CompanyListing[]> {
  const { data, error } = await supabaseAdmin
    .from('company_listings')
    .select('id, name, area_code, corporate_number, website_url, registry_date')
    .eq('service_key', need.service_key)
    .in('area_code', [c.region_code, NATIONWIDE])
    .is('unlisted_at', null)
    .is('hidden_at', null)
    .lte('created_at', need.chosen_at)
  if (error) throw error
  return orderCompanies(c.id, (data ?? []) as CompanyListing[])
}

const shownRow = (caseId: string, kind: 'ORGANIZATION' | 'COMPANY', itemId: string) => ({ case_id: caseId, item_kind: kind, item_id: itemId })
async function recordShown(rows: ReturnType<typeof shownRow>[]): Promise<void> {
  if (rows.length === 0) return
  const { error } = await supabaseAdmin.from('case_shown_suggestions').upsert(rows, { onConflict: 'case_id,item_kind,item_id', ignoreDuplicates: true })
  if (error) throw error
}

// 相談者の画面に出す支援団体・窓口と会社。必要なサービスの種類が決まっていない相談では、団体をそのまま返す。
// 会社を出してよいかは、ここで相談・指標・書き足しを読み直して決める(提案を作るのを待つあいだにも、緊急・機微に上がったり、運営が仕分けたりするため)。
// 出したものは記録する(case_shown_suggestions): 苦情のときに追えるように。前に出した団体は、会社を戻しても・指標を直しても、会社に替えない。
// justGenerated: 提案を作り終えたばかり。団体は保存したが種類はまだ、というあいだかもしれないので、種類が無くても出した団体を記録する。
// 記録できなければ投げる(呼ぶ側は会社を出さない)
export async function placeSuggestions<T extends { id: string }>(caseId: string, organizations: readonly T[], justGenerated: boolean): Promise<{ organizations: T[]; companies: CompanyListing[] }> {
  const { data: need, error: needError } = await supabaseAdmin.from('case_company_needs').select('service_key, chosen_at').eq('case_id', caseId).maybeSingle()
  if (needError) throw needError
  const organizationsOnly = { organizations: [...organizations], companies: [] }
  if (!need) {
    if (justGenerated) await recordShown(organizations.map((o) => shownRow(caseId, 'ORGANIZATION', o.id)))
    return organizationsOnly
  }
  // 呼ぶ側が団体を読んだあとに、団体と種類が保存されたとき。会社だけを出さず、次に開いたときに一緒に出す
  if (organizations.length === 0) {
    const { data: late, error: lateError } = await supabaseAdmin.from('case_suggestions').select('directory_entry_id').eq('case_id', caseId).limit(1)
    if (lateError) throw lateError
    if ((late ?? []).length > 0) return organizationsOnly
  }
  const [current, indicators, addenda, asked, seen] = await Promise.all([
    supabaseAdmin.from('cases').select(COMPANY_CASE_COLUMNS).eq('id', caseId).single(),
    loadIndicators(caseId),
    loadAddenda(caseId),
    supabaseAdmin.from('case_referrals').select('directory_entry_id').eq('case_id', caseId).neq('status', 'WITHDRAWN'),
    supabaseAdmin.from('case_shown_suggestions').select('item_kind, item_id').eq('case_id', caseId),
  ])
  const failed = current.error ?? asked.error ?? seen.error
  if (failed) throw failed
  const c = current.data as unknown as CompanyCase & { id: string }
  const seenKeys = new Set((seen.data ?? []).map((r) => `${r.item_kind} ${r.item_id}`))
  const kept = new Set([
    ...(asked.data ?? []).map((r) => r.directory_entry_id as string),
    ...(seen.data ?? []).filter((r) => r.item_kind === 'ORGANIZATION').map((r) => r.item_id as string),
  ])
  // 種類を選んだあとの書き足しがあれば(書き足しと提案づくりが重なったとき)、AI はその文の事情を見ていないので出さない
  const unread = addenda.some((a) => Date.parse(a.createdAt) > Date.parse(need.chosen_at as string))
  const allowed = !unread && companyEligible(c, indicators, addenda.map((a) => a.body))
  const placed = placeCompanies(organizations, kept, allowed ? await companiesFor(c, need as { service_key: string; chosen_at: string }) : [])
  const added = [
    ...placed.organizations.map((o) => shownRow(caseId, 'ORGANIZATION', o.id)),
    ...placed.companies.map((x) => shownRow(caseId, 'COMPANY', x.id)),
  ].filter((r) => !seenKeys.has(`${r.item_kind} ${r.item_id}`))
  await recordShown(added)
  return placed
}

// 運営の相談の画面に出す、選んだ種類と、相談者の画面に実際に出した会社。会社と関係のない相談では null。
// organizationIds: 実際に出した団体。種類が決まっていない相談では、提案した団体をそのまま出しているので null(記録がない)
export type ShownCompany = { id: string; name: string; service: string; area: string; website: string; firstShownAt: string; state: CompanyState }
export type CompanyRecord = { service: string | null; chosenAt: string | null; shown: ShownCompany[]; organizationIds: string[] | null }
export async function loadCompanyRecord(caseId: string): Promise<CompanyRecord | null> {
  const [need, seen] = await Promise.all([
    supabaseAdmin.from('case_company_needs').select('service_key, chosen_at').eq('case_id', caseId).maybeSingle(),
    supabaseAdmin.from('case_shown_suggestions').select('item_kind, item_id, first_shown_at').eq('case_id', caseId).order('first_shown_at', { ascending: true }),
  ])
  if (need.error ?? seen.error) throw need.error ?? seen.error
  const rows = (seen.data ?? []) as { item_kind: string; item_id: string; first_shown_at: string }[]
  const companies = rows.filter((r) => r.item_kind === 'COMPANY')
  if (!need.data && companies.length === 0) return null
  const { data, error } = companies.length > 0
    ? await supabaseAdmin.from('company_listings').select('id, name, service_key, area_code, website_url, hidden_at, unlisted_at').in('id', companies.map((r) => r.item_id))
    : { data: [], error: null }
  if (error) throw error
  const byId = new Map((data ?? []).map((x) => [x.id as string, x]))
  return {
    service: (need.data?.service_key as string | undefined) ?? null,
    chosenAt: (need.data?.chosen_at as string | undefined) ?? null,
    shown: companies.flatMap((r) => {
      const x = byId.get(r.item_id)
      return x ? [{ id: r.item_id, name: x.name as string, service: x.service_key as string, area: x.area_code as string, website: x.website_url as string, firstShownAt: r.first_shown_at, state: x.hidden_at ? 'HIDDEN' as const : x.unlisted_at ? 'UNLISTED' as const : 'SHOWN' as const }] : []
    }),
    organizationIds: need.data ? rows.filter((r) => r.item_kind === 'ORGANIZATION').map((r) => r.item_id) : null,
  }
}

// ---- 運営の画面(/admin/companies) ----
export const COMPANY_PAGE = 50
// SHOWN = 掲載中 / HIDDEN = 運営が掲載をやめた / UNLISTED = 取り込んだ一覧から無くなった
export const COMPANY_STATES = ['SHOWN', 'HIDDEN', 'UNLISTED'] as const
export type CompanyState = (typeof COMPANY_STATES)[number]
export type AdminCompany = {
  id: string
  service_key: string
  area_code: string
  name: string
  address: string
  corporate_number: string
  website_url: string
  evidence_urls: string[]
  source_checked_at: string
  hidden_at: string | null
  hidden_reason: string | null
}

export async function listCompanies(filter: { state: CompanyState; service: string | null; area: string | null; name: string; offset: number }): Promise<AdminCompany[]> {
  let query = supabaseAdmin.from('company_listings').select('id, service_key, area_code, name, address, corporate_number, website_url, evidence_urls, source_checked_at, hidden_at, hidden_reason')
  if (filter.state === 'HIDDEN') query = query.not('hidden_at', 'is', null)
  else query = filter.state === 'SHOWN' ? query.is('hidden_at', null).is('unlisted_at', null) : query.is('hidden_at', null).not('unlisted_at', 'is', null)
  if (filter.service) query = query.eq('service_key', filter.service)
  if (filter.area) query = query.eq('area_code', filter.area)
  if (filter.name) query = query.ilike('name', `%${filter.name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
  const { data, error } = await query.order('name', { ascending: true }).order('id', { ascending: true }).range(filter.offset, filter.offset + COMPANY_PAGE - 1)
  if (error) throw error
  return (data ?? []) as AdminCompany[]
}

// 掲載をやめる(reason あり)・戻す(null)。同じ会社(法人番号)は、種類と地域がいくつあってもまとめて変える。
// changed = 変えた行の数。logged = 操作を audit_logs に残せたか(変えた行がなければ、残すことがないので true)。その id の行がなければ null
export async function setCompanyHidden(id: string, reason: string | null, actorUserId: string): Promise<{ changed: number; logged: boolean } | null> {
  const { data: row, error } = await supabaseAdmin.from('company_listings').select('id, name, corporate_number').eq('id', id).maybeSingle()
  if (error) throw error
  if (!row) return null
  const now = new Date().toISOString()
  const update = supabaseAdmin.from('company_listings').update({ hidden_at: reason === null ? null : now, hidden_reason: reason, updated_at: now }).eq('corporate_number', row.corporate_number)
  const { data: changed, error: updateError } = await (reason === null ? update.not('hidden_at', 'is', null) : update.is('hidden_at', null)).select('id')
  if (updateError) throw updateError
  const count = (changed ?? []).length
  if (count === 0) return { changed: 0, logged: true }
  // 先に止めてから記録する。記録に失敗しても、止めた・戻したことは変えず、画面に知らせる
  const { error: logError } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: actorUserId, action: reason === null ? 'admin.company_show' : 'admin.company_hide', target_table: 'company_listings', target_id: id, metadata: { corporate_number: row.corporate_number, name: row.name, rows: count, ...(reason !== null && { reason }) } })
  if (logError) console.error('[companies] audit:', logError)
  return { changed: count, logged: !logError }
}
