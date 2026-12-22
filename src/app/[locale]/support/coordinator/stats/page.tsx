'use client'

// コーディネーターの画面「集計」(#212): 届いた相談の件数の帯と、社会課題 × 地域の困りごとヒートマップ。
// 件数は API が 5 件に満たない数を伏せて返す(src/lib/domain/coordinatorStats.ts)。画面では「5 件未満」と出すだけ。
// 地方の名前を押すと、その地方の都道府県ごとの表に切り替わる(12/22 代表の Staging の意見 ⑦)。
// スマホで列が 4 つ以上になるときは、選んだ 1 つの地域と全国の 2 列にする。都道府県も同じ欄から選べる
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { accessToken, apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Button, Card, cx, ErrorNote, Spinner, Tip } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { dayText, Segmented, SelectField } from '@/components/coordinator/parts'
import { useRegions } from '@/components/support/ServiceAreaPicker'
import type { FaceOption } from '@/components/support/useFace'
import { blockPrefectures, heatLevel, JP_BLOCKS, STATS_PERIODS, STATS_STATES, type HeatCell, type HeatMode, type HeatRow, type SafeCount, type StatsPeriod, type StatsSummary } from '@/lib/domain/coordinatorStats'
import { AREA_SUBJECTS, type AreaSubject } from '@/lib/domain/supportAreas'
import type { StatsColumnLabel, StatsRange } from '@/lib/server/coordinatorStats'

type Payload = {
  period: { from: string; to: string }
  canNarrow: boolean
  block: string | null
  subject: AreaSubject
  columns: StatsColumnLabel[]
  summary: StatsSummary
  totals: { cells: SafeCount[]; nation: SafeCount }
  rows: HeatRow[]
}

type Column = { key: string; label: string; total: SafeCount; cell: (row: HeatRow) => HeatCell; onOpen?: () => void }

const HEAT = ['bg-steel-faint text-mist', 'bg-heat-1 text-ink', 'bg-heat-2 text-ink', 'bg-heat-3 text-ink', 'bg-heat-4 text-white'] as const
const SWATCH = ['bg-steel-faint border border-line', 'bg-heat-1', 'bg-heat-2', 'bg-heat-3', 'bg-heat-4'] as const

// place: 都道府県ごとの表にしている地方の名前。件数もその地方だけになる
function Summary({ summary, place }: { summary: StatsSummary; place: string | null }) {
  const t = useTranslations('support.coordinator.data')
  const cells = [{ key: 'total' as const, value: summary.total }, ...STATS_STATES.map((key) => ({ key, value: summary[key] }))]
  return (
    <Card tone="support" className="p-3.5">
      <dl className="m-0 grid grid-cols-3 gap-3 md:grid-cols-6">
        {cells.map((c) => (
          <div key={c.key} className="flex flex-col gap-0.5">
            <dt className="text-t12_5 text-mist">{c.key === 'total' && place ? t('summary.totalIn', { place }) : t(`summary.${c.key}`)}</dt>
            <dd className={cx('m-0 font-bold', c.value === null ? 'text-t14 leading-[1.9] text-mist' : 'text-t18')}>
              {c.value !== null ? t('count', { count: c.value }) : t('few')}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

function HeatTable({ columns, rows, subject, mode, className }: { columns: Column[]; rows: HeatRow[]; subject: AreaSubject; mode: HeatMode; className?: string }) {
  const t = useTranslations('support.coordinator.data')
  const tSdgs = useTranslations('sdgs')
  return (
    <table className={cx('w-full table-fixed border-separate border-spacing-0.5', className)}>
      <thead>
        <tr>
          <th scope="col" className={cx('p-1 text-left text-t12 text-mist', columns.length > 3 ? 'w-[20%]' : 'w-[44%]')}>{t('issue')}</th>
          {columns.map((c) => (
            <th key={c.key} scope="col" className="px-0.5 py-1 text-center text-t12 text-ink-soft">
              {c.onOpen ? (
                <button type="button" onClick={c.onOpen} aria-label={t('openBlock', { place: c.label })} className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-tool border border-line-strong bg-paper px-1 text-t12 font-bold leading-[1.3] text-night hover:bg-steel-faint">
                  {c.label}<span aria-hidden>›</span>
                </button>
              ) : c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="px-1 py-1.5 text-left text-t13 font-bold"><span className="block pl-[calc(1.3em+6px)]">{t('summary.total')}</span></th>
          {columns.map((c) => <td key={c.key} className={cx('p-0 text-center', c.total === null ? 'text-t11_5 text-mist' : 'text-t14 font-bold')}>{c.total ?? t('few')}</td>)}
        </tr>
        {rows.map((r) => (
          <tr key={r.goal}>
            <th scope="row" className="px-1 py-0 text-left text-t13 font-bold"><span className="flex gap-1.5"><span className="min-w-[1.3em] shrink-0 text-right text-mist">{r.goal}</span><span>{tSdgs(`area.${subject}.${r.goal}`)}</span></span></th>
            {columns.map((c) => {
              const cell = c.cell(r)
              const level = heatLevel(cell, mode)
              return (
                <td key={c.key} className={cx('h-10 rounded-[4px] p-0 text-center', HEAT[level], level === 0 ? 'text-t11_5' : 'text-t14 font-bold')}>
                  {level === 0 ? (mode === 'count' ? t('few') : '—') : mode === 'count' ? cell.count : `${cell.percent}%`}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Stats({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const [period, setPeriod] = useState<StatsPeriod>('year')
  const [range, setRange] = useState<StatsRange>('all')
  const [subject, setSubject] = useState<AreaSubject>('PERSON')
  const [mode, setMode] = useState<HeatMode>('count')
  const [picked, setPicked] = useState<string | null>(null)
  const [block, setBlock] = useState<string | null>(null)
  const regions = useRegions('JP')
  const [downloading, setDownloading] = useState(false)
  const [csvFailed, setCsvFailed] = useState(false)
  const url = `/api/support/coordinator/stats?${new URLSearchParams({ face: face.key, period, range, subject, ...(block && { block }) })}`
  const { data, error } = useLoad(useCallback(() => apiFetch<Payload>(url), [url]))
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />

  const labelOf = (c: StatsColumnLabel) => c.kind === 'nation' ? t('data.nation') : c.kind === 'block' ? t(`data.block.${c.key}`) : c.name ? (locale === 'ja' ? c.name.local : c.name.en ?? c.name.local) : c.key
  const open = (key: string | null) => { setBlock(key); setPicked(null) }
  const columns: Column[] = data.columns.map((c, i) => ({
    key: c.key, label: labelOf(c), total: data.totals.cells[i], cell: (r) => r.cells[i],
    onOpen: c.kind === 'block' && blockPrefectures(c.key) ? () => open(c.key) : undefined,
  }))
  const nation: Column = { key: 'nation-all', label: t('data.nation'), total: data.totals.nation, cell: (r) => r.nation }
  const hasNation = data.columns.some((c) => c.kind === 'nation')
  // 比べる相手として全国の列を足す(担当の都道府県が多く、列が細くなりすぎるときは足さない)
  const wide = hasNation || columns.length > 10 ? columns : [...columns, nation]
  const narrow = wide.length <= 3
  const one = columns.find((c) => c.key === picked) ?? columns.find((_, i) => data.columns[i].own) ?? columns[0]
  const byBlock = data.block !== null || data.columns.some((c) => c.kind === 'block')
  const blockName = (key: string) => t(`data.block.${key}`)
  const regionName = (code: string) => { const r = regions?.find((x) => x.code === code); return r ? (locale === 'ja' ? r.name_local : r.name_en) : code }
  // スマホの「全国と比べる地域」: 地方の全体か、その中の都道府県を選ぶ
  const pick = (value: string) => {
    const [b, prefecture] = value.split(':')
    setBlock(prefecture ? b : null)
    setPicked(prefecture ?? b)
  }

  const download = async () => {
    setDownloading(true)
    setCsvFailed(false)
    try {
      const token = await accessToken()
      const res = await fetch(`${url}&format=csv`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const href = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = href
      a.download = `samasama-${data.period.from}-${data.period.to}.csv`
      a.click()
      setTimeout(() => URL.revokeObjectURL(href), 10_000)
    } catch {
      setCsvFailed(true)
    } finally {
      setDownloading(false)
    }
  }
  const legend = mode === 'count' ? (['count1', 'count2', 'count3', 'count4'] as const) : (['ratio1', 'ratio2', 'ratio3', 'ratio4'] as const)
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2.5">
        <div className="flex flex-wrap items-end gap-2.5">
          <Segmented label={t('data.periodLabel')} value={period} onChange={setPeriod} options={STATS_PERIODS.map((key) => ({ key, text: t(`data.period.${key}`) }))} />
          {data.canNarrow && (
            <SelectField label={t('data.rangeLabel')} value={range} onChange={(e) => { setRange(e.target.value === 'mine' ? 'mine' : 'all'); open(null) }}>
              <option value="all">{t('data.range.all')}</option>
              <option value="mine">{t('data.range.mine')}</option>
            </SelectField>
          )}
        </div>
        <Button tone="support" variant="outline" disabled={downloading} onClick={() => void download()}>{t('data.csv')}</Button>
      </div>
      {csvFailed && <ErrorNote>{t('data.csvFailed')}</ErrorNote>}
      {error !== null && <ErrorNote>{t('loadFailed')}</ErrorNote>}
      <span className="px-1 text-t12_5 text-ink-soft">{t('data.fromTo', { from: dayText(data.period.from, locale), to: dayText(data.period.to, locale) })}</span>
      <Summary summary={data.summary} place={data.block && blockName(data.block)} />
      <Card tone="support" className="flex flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <span className="flex items-center gap-3 text-t16 font-bold">{t('data.heatmap')}<Tip label={t('data.tipLabel')}>{t('data.tip')}</Tip></span>
          <span className="flex flex-wrap gap-2.5">
            <Segmented label={t('data.subjectLabel')} value={subject} onChange={setSubject} options={AREA_SUBJECTS.map((key) => ({ key, text: t(`data.subject.${key}`) }))} />
            <Segmented label={t('data.modeLabel')} value={mode} onChange={setMode} options={(['count', 'ratio'] as const).map((key) => ({ key, text: t(`data.mode.${key}`) }))} />
          </span>
        </div>
        {byBlock && (
          <div className="hidden min-h-[48px] flex-wrap items-end gap-3 md:flex">
            {data.block ? (
              <>
                <Button tone="support" variant="outline" onClick={() => open(null)}><span aria-hidden>‹ </span>{t('data.backToBlocks')}</Button>
                <SelectField label={t('data.blockLabel')} value={data.block} onChange={(e) => open(e.target.value)}>
                  {JP_BLOCKS.filter((b) => blockPrefectures(b.key)).map((b) => <option key={b.key} value={b.key}>{blockName(b.key)}</option>)}
                </SelectField>
              </>
            ) : <span className="self-center text-t13 text-ink-soft">{t('data.blockHint')}</span>}
          </div>
        )}
        <HeatTable columns={wide} rows={data.rows} subject={data.subject} mode={mode} className={narrow ? undefined : 'hidden md:table'} />
        {!narrow && one && (
          <div className="flex flex-col gap-3 md:hidden">
            {byBlock ? (
              <SelectField label={t('data.compare')} value={data.block ? `${data.block}:${one.key}` : one.key} onChange={(e) => pick(e.target.value)}>
                {JP_BLOCKS.map((b) => {
                  const inside = blockPrefectures(b.key)
                  return inside ? (
                    <optgroup key={b.key} label={blockName(b.key)}>
                      <option value={b.key}>{t('data.blockAll', { place: blockName(b.key) })}</option>
                      {inside.map((code) => <option key={code} value={`${b.key}:${code}`}>{regionName(code)}</option>)}
                    </optgroup>
                  ) : <option key={b.key} value={b.key}>{blockName(b.key)}</option>
                })}
              </SelectField>
            ) : (
              <SelectField label={t('data.compare')} value={one.key} onChange={(e) => setPicked(e.target.value)}>
                {columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </SelectField>
            )}
            <HeatTable columns={[{ ...one, onOpen: undefined }, nation]} rows={data.rows} subject={data.subject} mode={mode} />
          </div>
        )}
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-t12 text-ink-soft">
          {legend.map((key, i) => <li key={key} className="inline-flex items-center gap-1.5"><span aria-hidden className={cx('h-3.5 w-[18px] rounded-[3px]', SWATCH[i + 1])} />{t(`data.legend.${key}`)}</li>)}
          <li className="inline-flex items-center gap-1.5"><span aria-hidden className={cx('h-3.5 w-[18px] rounded-[3px]', SWATCH[0])} />{t(mode === 'count' ? 'data.few' : 'data.legend.noRatio')}</li>
        </ul>
      </Card>
    </>
  )
}

export default function CoordinatorStatsPage() {
  return <CoordinatorPage tab="data" wide>{(face) => <Stats face={face} />}</CoordinatorPage>
}
