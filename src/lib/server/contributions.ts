import 'server-only'

// 社会貢献の記録を読む。DB は 1 回に 1,000 行までしか返さないので、続きの行も読む(途中で切れると、合計が少なく出る)
import { supabaseAdmin } from '@/lib/supabase/server'
import type { OwnRow } from '@/lib/domain/contributionRecord'
import { helpedRows } from '@/lib/domain/score'

const DB_PAGE = 1000
// 相談の id で絞るときに、1 回に渡す数(問い合わせの URL が長くなりすぎないように)
const ID_CHUNK = 200
// 列がないときの、Postgres と PostgREST の誤り
const MISSING_COLUMN = ['42703', 'PGRST204']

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

// 記録の相談の印。読めない相談はどちらにも入れない(伏せる側)
//   open  = 機微でも18歳未満でもないと確かめたもの(ほかの人に見せる記録に、指標を載せてよい)
//   shown = そのうち、相談者が退会していないと確かめたもの(本人の画面に、困りごと・言葉・日付を出してよい)
export async function loadRecordCases(rows: readonly OwnRow[]): Promise<{ open: Set<string>; shown: Set<string> }> {
  const ids = [...new Set(rows.flatMap((r) => (r.case_id ? [r.case_id] : [])))]
  const found = await Promise.all(inChunks(ids).map(async (chunk) => {
    const { data, error } = await supabaseAdmin.from('cases').select('id, is_sensitive, is_minor, consultee_withdrawn_at').in('id', chunk)
    if (error) throw error
    return (data ?? []).filter((c) => c.is_sensitive === false && c.is_minor === false)
  }))
  const open = found.flat()
  return { open: new Set(open.map((c) => c.id as string)), shown: new Set(open.filter((c) => c.consultee_withdrawn_at === null).map((c) => c.id as string)) }
}
export const loadOpenCaseIds = async (rows: readonly OwnRow[]): Promise<Set<string>> => (await loadRecordCases(rows)).open

// 届いたことを最後に見せた時刻(users.contributions_seen_at)。読めないとき(移行の前で列がない場合も)は null にして、記録の画面は止めない
export async function loadContributionsSeen(userId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('users').select('contributions_seen_at').eq('id', userId).maybeSingle()
  if (error) {
    console.error('[contributions] seen:', error.code)
    return null
  }
  return (data?.contributions_seen_at as string | null | undefined) ?? null
}

// 見せ終えた印を進める。前の値より古い時刻では動かない。移行の前(列がない)は、何もしない
export async function markContributionsSeen(userId: string, at: string): Promise<void> {
  const { error } = await supabaseAdmin.from('users').update({ contributions_seen_at: at }).eq('id', userId).lt('contributions_seen_at', at)
  if (error && !MISSING_COLUMN.includes(error.code)) throw error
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
