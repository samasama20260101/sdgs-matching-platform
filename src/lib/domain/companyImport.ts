// 会社の一覧の取り込み(scripts/import-company-listings.mts)で、DB の行をどう変えるかの決まり(#207。純粋関数)。
//   - 一覧にある会社は、足すか、中身を新しくする。前に一覧から無くなった会社(unlisted_at)は、また載っていれば戻す
//   - 一覧から無くなった会社は、行を消さずに unlisted_at を付ける
//   - 運営が掲載をやめた会社(hidden_at)は戻さない。ほかの種類・地域で新しく載っていても、同じ会社(法人番号か、サイトのアドレスが同じ)なら止めたまま入れる
import { z } from 'zod'
import { COMPANY_SERVICE_KEYS, isCompanyArea, type CompanyServiceKey } from './companyServices'

// アドレスは相談者の画面のリンクになる。https:// で始まり、ユーザー名・パスワード(https://本物の名前@別のサイト)の無いものだけ
const website = z.string().max(500).regex(/^https:\/\/[^\s\\]+$/, 'https:// で始まる URL でない').refine((v) => {
  try {
    const url = new URL(v)
    return url.username === '' && url.password === '' && !/^https:\/\/[^/?#]*@/.test(v)
  } catch {
    return false
  }
}, 'サイトのアドレスとして読めないか、ユーザー名が入っている')
// 知らない種類は、このアプリの一覧(companyServices.ts)を直してから取り込む
const listingSchema = z.object({
  service: z.enum(COMPANY_SERVICE_KEYS as [CompanyServiceKey, ...CompanyServiceKey[]]),
  area: z.string().refine(isCompanyArea, '地域の値でない'),
  name: z.string().trim().min(1).max(200),
  address: z.string().trim().min(1),
  website_url: website,
  checked_at: z.iso.datetime(),
  evidence_urls: z.array(website),
  corporate_number: z.string().regex(/^\d{13}$/),
})
export const companyListFile = z.object({
  corporate_number_source: z.object({ data_date: z.iso.date() }),
  // 空の一覧を取り込むと、すべての会社が消えたことになるので断る
  listings: z.array(listingSchema).min(1),
}).superRefine(({ listings }, ctx) => {
  const seen = new Set<string>()
  listings.forEach((l, index) => {
    const key = `${l.service} ${l.area} ${l.corporate_number}`
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['listings', index], message: '同じ種類・地域に同じ会社が 2 つある' })
    seen.add(key)
  })
})
export type CompanyListFile = z.infer<typeof companyListFile>

export type ListingRow = {
  service_key: string
  area_code: string
  corporate_number: string
  name: string
  address: string
  website_url: string
  evidence_urls: string[]
  source_checked_at: string
  registry_date: string
}
export type ExistingListing = { id: string; service_key: string; area_code: string; corporate_number: string; website_url: string; unlisted_at: string | null; hidden_at: string | null; hidden_reason: string | null }

const keyOf = (r: { service_key: string; area_code: string; corporate_number: string }) => `${r.service_key} ${r.area_code} ${r.corporate_number}`
const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, '')

export type CompanyImportPlan = {
  // 新しい行。運営が掲載をやめた会社は、理由を写して止めたまま入れる
  added: (ListingRow & { hidden_reason: string | null })[]
  // 前からある行の中身。hidden_at には触らない
  updated: ListingRow[]
  // updated のうち、一覧に戻った行
  restored: number
  // 一覧から無くなった行の id
  unlisted: string[]
}

export function planCompanyImport(existing: readonly ExistingListing[], file: CompanyListFile): CompanyImportPlan {
  const current = new Map(existing.map((r) => [keyOf(r), r]))
  const stopped = existing.filter((r) => r.hidden_at !== null)
  const reasonByNumber = new Map(stopped.map((r) => [r.corporate_number, r.hidden_reason]))
  const reasonByHost = new Map(stopped.map((r) => [hostOf(r.website_url), r.hidden_reason]))
  const rows = file.listings.map((l): ListingRow => ({
    service_key: l.service, area_code: l.area, corporate_number: l.corporate_number, name: l.name, address: l.address, website_url: l.website_url,
    evidence_urls: l.evidence_urls, source_checked_at: l.checked_at, registry_date: file.corporate_number_source.data_date,
  }))
  const incoming = new Set(rows.map(keyOf))
  const updated = rows.filter((r) => current.has(keyOf(r)))
  return {
    added: rows.filter((r) => !current.has(keyOf(r))).map((r) => ({ ...r, hidden_reason: reasonByNumber.get(r.corporate_number) ?? reasonByHost.get(hostOf(r.website_url)) ?? null })),
    updated,
    restored: updated.filter((r) => current.get(keyOf(r))!.unlisted_at !== null).length,
    unlisted: existing.filter((r) => r.unlisted_at === null && !incoming.has(keyOf(r))).map((r) => r.id),
  }
}
