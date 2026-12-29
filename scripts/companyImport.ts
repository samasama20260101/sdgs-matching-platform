// 会社の一覧を DB に入れる処理(scripts/import-company-listings.mts の本体。scripts/tests/companyListingsDb.test.ts が service_role で動かす)。
// 何を足す・変える・止めるかは src/lib/domain/companyImport.ts が決める
import type { SupabaseClient } from '@supabase/supabase-js'
import { planCompanyImport, type CompanyListFile, type ExistingListing } from '../src/lib/domain/companyImport'

const PAGE = 1000
const chunks = <T>(rows: readonly T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size))

// apply が false なら、DB を読んで件数を出すだけ
export async function importCompanies(supabase: Pick<SupabaseClient, 'from'>, file: CompanyListFile, apply: boolean, log: (line: string) => void): Promise<void> {
  const table = () => supabase.from('company_listings')
  // DB の誤りの詳しい文には行の中身(会社の名前)が入るので、番号と要点だけを出す
  const check = ({ error }: { error: { code?: string; message: string } | null }) => { if (error) throw new Error(`${error.code ?? ''} ${error.message}`) }

  const existing: ExistingListing[] = []
  for (;;) {
    const { data, error } = await table().select('id, service_key, area_code, corporate_number, website_url, unlisted_at, hidden_at, hidden_reason').order('id').range(existing.length, existing.length + PAGE - 1)
    if (error) throw error
    existing.push(...(data as ExistingListing[]))
    if (data.length < PAGE) break
  }

  const plan = planCompanyImport(existing, file)
  const stopped = plan.added.filter((r) => r.hidden_reason !== null).length
  log(`一覧 ${file.listings.length} 件 / DB ${existing.length} 件 / 新規 ${plan.added.length}(うち運営が掲載をやめた会社 ${stopped} は止めたまま) / 更新 ${plan.updated.length}(うち一覧に戻った ${plan.restored}) / 一覧から無くなった ${plan.unlisted.length}(消さずに出さなくする)`)
  if (!apply) {
    log('ドライラン。書き込むには --apply を付ける')
    return
  }

  const now = new Date().toISOString()
  // 新しい行と前からある行を 1 回で送らない: 配列の upsert は全行の列の和で送るので、前からある行の hidden_at が空で上書きされる
  for (const rows of chunks(plan.added, 500)) check(await table().insert(rows.map((r) => ({ ...r, hidden_at: r.hidden_reason === null ? null : now }))))
  for (const rows of chunks(plan.updated, 500)) check(await table().upsert(rows.map((r) => ({ ...r, unlisted_at: null, updated_at: now })), { onConflict: 'service_key,area_code,corporate_number' }))
  for (const ids of chunks(plan.unlisted, 100)) check(await table().update({ unlisted_at: now, updated_at: now }).in('id', ids))

  const { count, error } = await table().select('id', { count: 'exact', head: true }).is('unlisted_at', null).is('hidden_at', null)
  if (error) throw error
  log(`完了。いま出せる会社 ${count} 件`)
}
