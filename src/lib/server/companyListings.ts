import 'server-only'

// 相談の提案に添える会社(#207)。相談が来てから探すことはせず、先に作って確かめた一覧(DB の company_listings)を引くだけ。
// 種類を選ぶ AI に渡すのは、伏せて囲んだ相談文だけで、会社の側には何も渡さない。決まりは src/lib/domain/companySuggestion.ts。
// どの関数も、呼ぶ側が companyListingsEnabled を見てから呼ぶ(無い環境では、AI も DB も呼ばない)
import { generateJson } from '@/lib/ai/client'
import { COMPANY_SERVICE_SCHEMA, buildCompanyServicePrompt, parseCompanyService } from '@/lib/ai/prompts/chooseCompanyService'
import { fenceConsultation } from '@/lib/aiSafety'
import { NATIONWIDE, type CompanyServiceKey } from '@/lib/domain/companyServices'
import { companyEligible, orderCompanies, type CompanyCase } from '@/lib/domain/companySuggestion'
import type { SubjectType } from '@/lib/domain/intake'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'

// 支援団体の提案(埋め込み 8 秒 + AI 20 秒)と並べて呼ぶ。提案づくりを遅らせず、Workers の 30 秒の打ち切りにも収まる長さ
const CHOOSE_TIMEOUT_MS = 10_000
// 出力の上限(考える分を含む。答えは 1 語)
const CHOOSE_MAX_TOKENS = 2048

// 相談に要るサービスの種類。要らない・AI が使えない・壊れた答えは null(会社を出さない)
export async function chooseCompanyService(subject: SubjectType, body: string): Promise<CompanyServiceKey | null> {
  const result = await generateJson('company_need', buildCompanyServicePrompt({ subject, fencedText: fenceConsultation(maskPii(body)) }), { schema: COMPANY_SERVICE_SCHEMA, maxTokens: CHOOSE_MAX_TOKENS, timeoutMs: CHOOSE_TIMEOUT_MS })
  return result.ok ? parseCompanyService(result.json) : null
}

// 選んだ種類を残す。書き足しで選び直して要らなくなったときは、前に選んだ種類を消す
export async function saveCompanyNeed(caseId: string, service: CompanyServiceKey | null): Promise<void> {
  const { error } = service
    ? await supabaseAdmin.from('case_company_needs').upsert({ case_id: caseId, service_key: service, chosen_at: new Date().toISOString() }, { onConflict: 'case_id' })
    : await supabaseAdmin.from('case_company_needs').delete().eq('case_id', caseId)
  if (error) throw error
}

export type CompanyListing = { id: string; name: string; area_code: string; corporate_number: string; website_url: string; registry_date: string }

// この相談に出してよい会社を、出す順に返す(何社まで出すかは placeCompanies)。
// 種類を選んだあとに一覧へ足された会社は出さない(もう見せた団体を、あとから会社に替えないため)
export async function companiesForCase(c: CompanyCase & { id: string }): Promise<CompanyListing[]> {
  if (!companyEligible(c) || !c.region_code) return []
  const { data: need, error: needError } = await supabaseAdmin.from('case_company_needs').select('service_key, chosen_at').eq('case_id', c.id).maybeSingle()
  if (needError) throw needError
  if (!need) return []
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
// 変えた行の数を返す。その id の行がなければ null
export async function setCompanyHidden(id: string, reason: string | null, actorUserId: string): Promise<number | null> {
  const { data: row, error } = await supabaseAdmin.from('company_listings').select('id, name, corporate_number').eq('id', id).maybeSingle()
  if (error) throw error
  if (!row) return null
  const now = new Date().toISOString()
  const update = supabaseAdmin.from('company_listings').update({ hidden_at: reason === null ? null : now, hidden_reason: reason, updated_at: now }).eq('corporate_number', row.corporate_number)
  const { data: changed, error: updateError } = await (reason === null ? update.not('hidden_at', 'is', null) : update.is('hidden_at', null)).select('id')
  if (updateError) throw updateError
  const count = (changed ?? []).length
  // 先に止めてから記録する。記録に失敗しても、止めた・戻したことは変えない
  if (count > 0) {
    const { error: logError } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: actorUserId, action: reason === null ? 'admin.company_show' : 'admin.company_hide', target_table: 'company_listings', target_id: id, metadata: { corporate_number: row.corporate_number, name: row.name, rows: count, ...(reason !== null && { reason }) } })
    if (logError) console.error('[companies] audit:', logError)
  }
  return count
}
