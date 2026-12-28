import 'server-only'

// 社会貢献の記録を読む。DB は 1 回に 1,000 行までしか返さないので、続きの行も読む(途中で切れると、合計が少なく出る)
import { supabaseAdmin } from '@/lib/supabase/server'
import type { OwnRow } from '@/lib/domain/contributionRecord'
import { helpedRows } from '@/lib/domain/score'

const DB_PAGE = 1000
// 相談の id で絞るときに、1 回に渡す数(問い合わせの URL が長くなりすぎないように)
const ID_CHUNK = 200

export const inChunks = <T>(ids: readonly T[]): T[][] => Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, i) => ids.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK))

// 条件に当てはまる行をすべて読む。q は、並べ方(一意に決まるもの)まで付けて渡す
export async function allPages<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += DB_PAGE) {
    const { data, error } = await q(from, from + DB_PAGE - 1)
    if (error) throw error
    const page = (data ?? []) as T[]
    rows.push(...page)
    if (page.length < DB_PAGE) return rows
  }
}

// その人の記録(新しい順)
export function loadContributions(userId: string): Promise<OwnRow[]> {
  return allPages<OwnRow>((from, to) => supabaseAdmin
    .from('contributions')
    .select('kind, indicator_codes, case_id, organization_id, recruitment_application_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false }).order('id', { ascending: true })
    .range(from, to))
}

// 記録の相談のうち、機微でも18歳未満でもないと確かめたもの。読めない相談は入れない(指標を伏せる側)
export async function loadOpenCaseIds(rows: readonly OwnRow[]): Promise<Set<string>> {
  const ids = [...new Set(rows.flatMap((r) => (r.case_id ? [r.case_id] : [])))]
  const found = await Promise.all(inChunks(ids).map(async (chunk) => {
    const { data, error } = await supabaseAdmin.from('cases').select('id, is_sensitive, is_minor').in('id', chunk)
    if (error) throw error
    return (data ?? []).filter((c) => c.is_sensitive === false && c.is_minor === false).map((c) => c.id as string)
  }))
  return new Set(found.flat())
}

// 手伝いの記録が指す応募 → 募集した団体の id。応募の写しは読まない
export async function helpedOrganizations(rows: readonly OwnRow[]): Promise<Map<string, string>> {
  const ids = helpedRows(rows).flatMap((r) => (r.recruitment_application_id ? [r.recruitment_application_id] : []))
  const applications = (await Promise.all(inChunks(ids).map(async (chunk) => {
    const { data, error } = await supabaseAdmin.from('recruitment_applications').select('id, recruitment_id').in('id', chunk)
    if (error) throw error
    return (data ?? []) as { id: string; recruitment_id: string }[]
  }))).flat()
  const owners = new Map((await Promise.all(inChunks([...new Set(applications.map((a) => a.recruitment_id))]).map(async (chunk) => {
    const { data, error } = await supabaseAdmin.from('recruitments').select('id, organization_id').in('id', chunk)
    if (error) throw error
    return (data ?? []).map((r) => [r.id as string, r.organization_id as string] as const)
  }))).flat())
  return new Map(applications.flatMap((a) => { const org = owners.get(a.recruitment_id); return org ? [[a.id, org] as const] : [] }))
}

// 公開や証明ができる記録(解決した相談か、手伝い)があるか
export async function hasOwnRecord(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('contributions').select('id').eq('user_id', userId).eq('kind', 'RESOLVED').limit(1)
  if (error) throw error
  if ((data ?? []).length > 0) return true
  const helps = await allPages<Pick<OwnRow, 'kind' | 'recruitment_application_id'>>((from, to) => supabaseAdmin
    .from('contributions').select('kind, recruitment_application_id').eq('user_id', userId).in('kind', ['HELPED', 'CORRECTION']).order('id', { ascending: true }).range(from, to))
  return helpedRows(helps).length > 0
}
