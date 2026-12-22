import 'server-only'

// コーディネーターの集計の読み込み(#212)。相談の本文・題は読まない。伏せ方は src/lib/domain/coordinatorStats.ts
import { supabaseAdmin } from '@/lib/supabase/server'
import { blockColumns, blockPrefectures, JP_BLOCKS, municipalityColumns, prefectureColumns, type StatsCase, type StatsColumn } from '@/lib/domain/coordinatorStats'
import type { Assignment } from '@/lib/domain/coordinator'
import { caseIdsWithOffers, indicatorCodesOf, municipalityParents } from './coordinator'

const PAGE = 1000

export async function loadStatsCases(sinceIso: string): Promise<StatsCase[]> {
  type Row = { id: string; subject_type: string; status: string; region_code: string | null; municipality_code: string | null; indicators: unknown }
  const rows: Row[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin.from('cases')
      .select('id, subject_type, status, region_code, municipality_code, indicators:intake_qna->indicators')
      .gte('created_at', sinceIso).neq('status', 'CANCELLED')
      .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as unknown as Row[]))
    if ((data ?? []).length < PAGE) break
  }
  const [offered, parents] = await Promise.all([caseIdsWithOffers(rows.map((r) => r.id)), municipalityParents(rows.map((r) => r.municipality_code))])
  return rows.map((r) => ({
    subjectType: r.subject_type,
    indicatorCodes: indicatorCodesOf(r.indicators),
    regionCode: r.region_code,
    municipalityCode: r.municipality_code,
    municipalityParentCode: r.municipality_code ? parents.get(r.municipality_code) ?? null : null,
    status: r.status,
    hasOffer: offered.has(r.id),
  }))
}

export type StatsRange = 'all' | 'mine'
// own = 担当の都道府県が入る地方(スマホで全国と比べる地域の初期値)
export type StatsColumnLabel = { key: string; kind: 'block' | 'prefecture' | 'municipality' | 'nation'; name: { local: string; en: string | null } | null; own?: boolean }

// 列の決め方: 市区町村は 自分の市区町村・同じ都道府県・全国 の 3 列。
// 中間支援団体は、全国なら 8 つの地方、担当の地域なら担当の都道府県(担当が全国なら地方のまま)。
// block: 8 つの地方の表から選んだ地方。その中の都道府県を列にする(使わなかったら null を返す)
export async function statsLayout(a: Assignment, range: StatsRange, block: string | null): Promise<{ columns: StatsColumn[]; labels: StatsColumnLabel[]; within: (c: StatsCase) => boolean; block: string | null }> {
  if (a.municipalityCode) {
    const { data: city, error } = await supabaseAdmin.from('municipalities').select('name, prefecture_code').eq('code', a.municipalityCode).single()
    if (error) throw error
    const prefecture = city.prefecture_code as string
    const columns = municipalityColumns(a.municipalityCode, prefecture)
    const names = await regionNames([prefecture])
    return {
      columns,
      labels: [{ key: 'own', kind: 'municipality', name: { local: city.name as string, en: null } }, { key: prefecture, kind: 'prefecture', name: names.get(prefecture) ?? null }, { key: 'nation', kind: 'nation', name: null }],
      within: range === 'mine' ? columns[0].includes : () => true,
      block: null,
    }
  }
  const mine = range === 'mine' && a.regionCodes.length > 0
  const inBlock = mine ? null : blockPrefectures(block)
  const list = mine ? a.regionCodes : inBlock
  if (list) {
    const codes = new Set(list)
    const names = await regionNames(list)
    return {
      columns: prefectureColumns(list),
      labels: list.map((key) => ({ key, kind: 'prefecture' as const, name: names.get(key) ?? null, own: !mine && a.regionCodes.includes(key) })),
      within: (c) => c.regionCode !== null && codes.has(c.regionCode),
      block: inBlock && block,
    }
  }
  return { block: null, columns: blockColumns(), labels: JP_BLOCKS.map((b) => ({ key: b.key, kind: 'block' as const, name: null, own: b.prefectures.some((n) => a.regionCodes.includes(`JP-${String(n).padStart(2, '0')}`)) })), within: () => true }
}

async function regionNames(codes: readonly string[]): Promise<Map<string, { local: string; en: string | null }>> {
  const { data, error } = await supabaseAdmin.from('regions').select('code, name_local, name_en').in('code', [...codes])
  if (error) throw error
  return new Map((data ?? []).map((r) => [r.code as string, { local: r.name_local as string, en: (r.name_en as string | null) ?? null }]))
}
