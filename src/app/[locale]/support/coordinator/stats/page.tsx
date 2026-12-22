'use client'

// コーディネーターの画面「集計」(#212): 届いた相談の件数の帯と、社会課題 × 地域の困りごとヒートマップ。
// 件数は API が 5 件ごとに切り捨て、5 件に満たない数を伏せて返す(src/lib/domain/coordinatorStats.ts)。画面では「5 件未満」と出すだけ。
// スマホで列が 4 つ以上になるときは、選んだ 1 つの地域と全国の 2 列にする
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { accessToken, apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Button, Card, cx, ErrorNote, Spinner, Tip } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { dayText, Segmented, SelectField } from '@/components/coordinator/parts'
import type { FaceOption } from '@/components/support/useFace'
import { heatLevel, STATS_PERIODS, STATS_STATES, type HeatCell, type HeatMode, type HeatRow, type StatsPeriod, type StatsSummary } from '@/lib/domain/coordinatorStats'
import { AREA_SUBJECTS, type AreaSubject } from '@/lib/domain/supportAreas'
import type { StatsColumnLabel, StatsRange } from '@/lib/server/coordinatorStats'

type Payload = {
  period: { from: string; to: string }
  canNarrow: boolean
  subject: AreaSubject
  columns: StatsColumnLabel[]
  summary: StatsSummary
  rows: HeatRow[]
}

const HEAT = ['bg-steel-faint text-mist', 'bg-heat-1 text-ink', 'bg-heat-2 text-ink', 'bg-heat-3 text-ink', 'bg-heat-4 text-white'] as const
const SWATCH = ['bg-steel-faint border border-line', 'bg-heat-1', 'bg-heat-2', 'bg-heat-3', 'bg-heat-4'] as const

function Summary({ summary }: { summary: StatsSummary }) {
  const t = useTranslations('support.coordinator.data')
  const cells = [{ key: 'total' as const, value: summary.total }, ...STATS_STATES.map((key) => ({ key, value: summary[key] }))]
  return (
    <Card tone="support" className="p-3.5">
      <dl className="m-0 grid grid-cols-3 gap-3 md:grid-cols-6">
        {cells.map((c) => (
          <div key={c.key} className="flex flex-col gap-0.5">
            <dt className="text-t12_5 text-mist">{t(`summary.${c.key}`)}</dt>
            <dd className={cx('m-0 font-bold', c.value === null ? 'text-t14 leading-[1.9] text-mist' : 'text-t18')}>
              {c.value !== null ? t('count', { count: c.value }) : t('few')}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

function HeatTable({ columns, rows, subject, mode, className }: { columns: { key: string; label: string; cell: (row: HeatRow) => HeatCell }[]; rows: HeatRow[]; subject: AreaSubject; mode: HeatMode; className?: string }) {
  const t = useTranslations('support.coordinator.data')
  const tSdgs = useTranslations('sdgs')
  return (
    <table className={cx('w-full table-fixed border-separate border-spacing-0.5', className)}>
      <thead>
        <tr>
          <th scope="col" className={cx('p-1 text-left text-t12 text-mist', columns.length > 3 ? 'w-[20%]' : 'w-[44%]')}>{t('issue')}</th>
          {columns.map((c) => <th key={c.key} scope="col" className="px-0.5 py-1 text-center text-t12 text-ink-soft">{c.label}</th>)}
        </tr>
      </thead>
      <tbody>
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
  const [downloading, setDownloading] = useState(false)
  const [csvFailed, setCsvFailed] = useState(false)
  const url = `/api/support/coordinator/stats?${new URLSearchParams({ face: face.key, period, range, subject })}`
  const { data, error } = useLoad(useCallback(() => apiFetch<Payload>(url), [url]))
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />

  const labelOf = (c: StatsColumnLabel) => c.kind === 'nation' ? t('data.nation') : c.kind === 'block' ? t(`data.block.${c.key}`) : c.name ? (locale === 'ja' ? c.name.local : c.name.en ?? c.name.local) : c.key
  const columns = data.columns.map((c, i) => ({ key: c.key, label: labelOf(c), cell: (r: HeatRow) => r.cells[i] }))
  const nation = { key: 'nation-all', label: t('data.nation'), cell: (r: HeatRow) => r.nation }
  const hasNation = data.columns.some((c) => c.kind === 'nation')
  // 担当の都道府県だけの表には、比べる相手として全国の列を足す
  const wide = hasNation || columns.length > 7 ? columns : [...columns, nation]
  const narrow = wide.length <= 3
  const one = columns.find((c) => c.key === picked) ?? columns.find((_, i) => data.columns[i].own) ?? columns[0]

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
            <SelectField label={t('data.rangeLabel')} value={range} onChange={(e) => setRange(e.target.value === 'mine' ? 'mine' : 'all')}>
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
      <Summary summary={data.summary} />
      <Card tone="support" className="flex flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <span className="flex items-center gap-3 text-t16 font-bold">{t('data.heatmap')}<Tip label={t('data.tipLabel')}>{t('data.tip')}</Tip></span>
          <span className="flex flex-wrap gap-2.5">
            <Segmented label={t('data.subjectLabel')} value={subject} onChange={setSubject} options={AREA_SUBJECTS.map((key) => ({ key, text: t(`data.subject.${key}`) }))} />
            <Segmented label={t('data.modeLabel')} value={mode} onChange={setMode} options={(['count', 'ratio'] as const).map((key) => ({ key, text: t(`data.mode.${key}`) }))} />
          </span>
        </div>
        <HeatTable columns={wide} rows={data.rows} subject={data.subject} mode={mode} className={narrow ? undefined : 'hidden md:table'} />
        {!narrow && one && (
          <div className="flex flex-col gap-3 md:hidden">
            <SelectField label={t('data.compare')} value={one.key} onChange={(e) => setPicked(e.target.value)}>
              {columns.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </SelectField>
            <HeatTable columns={[one, nation]} rows={data.rows} subject={data.subject} mode={mode} />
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
