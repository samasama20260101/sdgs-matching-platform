'use client'

// コーディネーターの画面「集計」(#212): 紺の面に届いた相談の件数と状態の帯、その下に社会課題 × 地域の困りごとヒートマップ(#219)。
// 件数は API が 5 件に満たない数を伏せて返す(src/lib/domain/coordinatorStats.ts)。画面では「5 件未満」と出すだけ。
// 機微・18歳未満の相談も数に入るので、2段階認証がまだの人には、件数の代わりに認証アプリの確認を出す。
// 地方の名前を押すと、その地方の都道府県ごとの表に切り替わる(12/22 代表の Staging の意見 ⑦)。
// スマホで列が 4 つ以上になるときは、選んだ 1 つの地域と全国の 2 列にする。都道府県も同じ欄から選べる
import { Fragment, useCallback, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { accessToken, ApiError, apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { LineIcon } from '@/components/app/LineIcon'
import { MfaGate } from '@/components/app/MfaGate'
import { useSession } from '@/components/app/SessionProvider'
import { Button, cx, ErrorNote, Heading, Lead, Segmented, SelectField, Spinner, Tip } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { CoordinatorBar, CoordinatorPage, coordinatorHref } from '@/components/coordinator/CoordinatorPage'
import { columnLabel, dayText } from '@/components/coordinator/parts'
import { Goal } from '@/components/support/caseText'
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

// 表に足す全国の列の key
const NATION = 'nation-all'

type Column = { key: string; label: string; total: SafeCount; cell: (row: HeatRow) => HeatCell; onOpen?: () => void }

// 5 件未満のところは塗らない。4 だけ白い文字を載せる
const HEAT = ['text-mist', 'bg-heat-1 text-ink', 'bg-heat-2 text-ink', 'bg-heat-3 text-ink', 'bg-heat-4 text-white'] as const
const SWATCH = ['bg-heat-1', 'bg-heat-2', 'bg-heat-3', 'bg-heat-4'] as const
// 状態の帯の色。まだ支えがない相談だけを水色で目立たせる
const STATE_BAR: Record<(typeof STATS_STATES)[number], string> = { waiting: 'bg-lamp', offered: 'bg-heat-2', supporting: 'bg-heat-3', resolved: 'bg-heat-1', closed: 'bg-mist-light' }

// 届いた相談の件数と、状態ごとの帯。帯の長さは件数に比例させ、5 件に満たない状態は帯にせず文字で並べる。
// place: 都道府県ごとの表にしている地方の名前。件数もその地方だけになる
function Summary({ summary, place, period, controls }: { summary: StatsSummary; place: string | null; period: string; controls: ReactNode }) {
  const t = useTranslations('support.coordinator.data')
  const counted = STATS_STATES.flatMap((key) => { const n = summary[key]; return n === null ? [] : [{ key, n }] })
  const few = STATS_STATES.filter((key) => summary[key] === null)
  return (
    <section className="flex flex-col gap-8 bg-night px-6 py-6 text-white max-[22.5rem]:px-4 desk:p-8">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-6">
        <div className="flex flex-col gap-2">
          <span className="text-body text-on-night">{period}{place && ` ・ ${t('summary.totalIn', { place })}`}</span>
          <span className="font-light leading-none tabular-nums text-hero">{summary.total === null ? <span className="text-title">{t('few')}</span> : t('count', { count: summary.total })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4">{controls}</div>
      </div>
      <dl className="m-0 flex flex-wrap items-end gap-x-0.5 gap-y-6">
        {counted.map(({ key, n }) => (
          <div key={key} style={{ flex: `${n} 1 0` }} className="flex min-w-[88px] flex-col gap-2">
            <span aria-hidden className={cx('h-2', STATE_BAR[key])} />
            <dt className="text-body text-on-night">{t(`summary.${key}`)}</dt>
            <dd className="m-0 whitespace-nowrap text-title font-light leading-none tabular-nums">{t('count', { count: n })}</dd>
          </div>
        ))}
        {few.length > 0 && (
          <div className={cx('grid grid-cols-[auto_auto] gap-x-4 whitespace-nowrap text-body text-on-night', counted.length > 0 && 'desk:pl-8')}>
            {few.map((key) => <Fragment key={key}><dt>{t(`summary.${key}`)}</dt><dd className="m-0">{t('few')}</dd></Fragment>)}
          </div>
        )}
      </dl>
    </section>
  )
}

// bars: 全国の列に、件数に比例した横棒を添える(パソコンの幅の表)
function HeatTable({ columns, rows, subject, mode, bars = false, className }: { columns: Column[]; rows: HeatRow[]; subject: AreaSubject; mode: HeatMode; bars?: boolean; className?: string }) {
  const t = useTranslations('support.coordinator.data')
  const nationMax = Math.max(1, ...rows.map((r) => (mode === 'count' ? r.nation.count : r.nation.percent) ?? 0))
  const isBar = (c: Column) => bars && c.key === NATION
  return (
    <table className={cx('w-full table-fixed border-separate border-spacing-0.5', className)}>
      <thead>
        <tr>
          <th scope="col" className={cx('py-2 pr-2 text-left text-note font-normal text-mist', columns.length > 3 ? 'w-[18%]' : 'w-[44%]')}>{t('issue')}</th>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={cx('px-0.5 py-1 text-note font-normal text-mist desk:text-body', isBar(c) ? 'w-[15%] pl-6 text-left' : 'text-center')}>
              {c.onOpen ? (
                <button type="button" onClick={c.onOpen} aria-label={t('openBlock', { place: c.label })} className="min-h-[44px] w-full leading-[1.4] text-night underline underline-offset-4 hover:text-night-soft">
                  {c.label}
                </button>
              ) : c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className="py-2 pr-2 text-left text-body font-normal text-ink-soft">{t('summary.total')}</th>
          {columns.map((c) => <td key={c.key} className={cx('p-0 tabular-nums text-ink-soft', isBar(c) ? 'pl-6 text-left' : 'text-center', c.total === null ? 'text-note' : 'text-body')}>{c.total ?? t('few')}</td>)}
        </tr>
        {rows.map((r) => (
          <tr key={r.goal}>
            <th scope="row" className="py-0 pr-2 text-left text-body font-normal"><Goal subject={subject} goal={r.goal} wrap /></th>
            {columns.map((c) => {
              const cell = c.cell(r)
              const level = heatLevel(cell, mode)
              const value = mode === 'count' ? cell.count : cell.percent
              const text = value === null ? (mode === 'count' ? t('few') : '—') : mode === 'count' ? value : `${value}%`
              if (isBar(c)) {
                return (
                  <td key={c.key} className="h-12 p-0 pl-6">
                    <span className="flex items-center gap-2">
                      <span className={cx('min-w-12 shrink-0 tabular-nums', value === null ? 'text-note text-mist' : 'text-lead font-bold')}>{text}</span>
                      {value !== null && <span aria-hidden className="flex-1"><span className="block h-2 bg-heat-4" style={{ width: `${(value / nationMax) * 100}%` }} /></span>}
                    </span>
                  </td>
                )
              }
              // 全国は件数がいつも多く、色を付けるとどの行も濃くなって比べられないので、数字だけにする
              return <td key={c.key} className={cx('h-12 p-0 text-center tabular-nums', c.key === NATION ? 'font-bold' : HEAT[level], value === null ? 'text-note' : 'text-lead')}>{text}</td>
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
  const [showFew, setShowFew] = useState(false)
  const url = `/api/support/coordinator/stats?${new URLSearchParams({ face: face.key, period, range, subject, ...(block && { block }) })}`
  const { refresh } = useSession()
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<Payload>(url), [url]))
  if (error instanceof ApiError && error.code === 'MFA_REQUIRED') {
    return (
      <>
        <CoordinatorBar tab="data" face={face} />
        <div className="p-6 max-[22.5rem]:px-4 desk:p-8"><div className="flex max-w-[480px] flex-col gap-4"><Lead>{t('data.mfaLead')}</Lead><MfaGate purpose="member" onVerified={async () => { await refresh(); await reload() }} /></div></div>
      </>
    )
  }
  if (!data) return <><CoordinatorBar tab="data" face={face} />{error ? <div className="p-6 desk:p-8"><ErrorNote>{t('loadFailed')}</ErrorNote></div> : <Spinner />}</>

  const labelOf = (c: StatsColumnLabel) => columnLabel(c, t, locale)
  const open = (key: string | null) => { setBlock(key); setPicked(null) }
  const columns: Column[] = data.columns.map((c, i) => ({
    key: c.key, label: labelOf(c), total: data.totals.cells[i], cell: (r) => r.cells[i],
    onOpen: c.kind === 'block' && blockPrefectures(c.key) ? () => open(c.key) : undefined,
  }))
  const nation: Column = { key: NATION, label: t('data.nation'), total: data.totals.nation, cell: (r) => r.nation }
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
  // どの地域も、全国でも 5 件に満たない社会課題は、はじめは畳んでおく
  const allFew = (r: HeatRow) => r.nation.count === null && r.cells.every((c) => c.count === null)
  const fewRows = data.rows.filter(allFew).length
  const rows = showFew ? data.rows : data.rows.filter((r) => !allFew(r))
  return (
    <>
      <CoordinatorBar tab="data" face={face} tools={(
        <>
          <ButtonLink variant="outline" href={`${coordinatorHref('/report', face.key)}&${new URLSearchParams({ period, range, ...(data.block && { block: data.block }) })}`}>{t('data.report.open')}</ButtonLink>
          <Button variant="outline" disabled={downloading} onClick={() => void download()}>{t('data.csv', { from: dayText(data.period.from, locale), to: dayText(data.period.to, locale) })}</Button>
        </>
      )} />
      <Summary
        summary={data.summary}
        place={data.block && blockName(data.block)}
        period={t('data.fromTo', { from: dayText(data.period.from, locale), to: dayText(data.period.to, locale) })}
        controls={(
          <>
            <Segmented onNight label={t('data.periodLabel')} value={period} onChange={setPeriod} options={STATS_PERIODS.map((key) => ({ key, text: t(`data.period.${key}`) }))} />
            {data.canNarrow && (
              <SelectField onNight hideLabel label={t('data.rangeLabel')} value={range} onChange={(e) => { setRange(e.target.value === 'mine' ? 'mine' : 'all'); open(null) }}>
                <option value="all">{t('data.range.all')}</option>
                <option value="mine">{t('data.range.mine')}</option>
              </SelectField>
            )}
          </>
        )}
      />
      <section className="flex flex-col gap-4 px-6 py-6 max-[22.5rem]:px-4 desk:p-8">
        {csvFailed && <ErrorNote>{t('data.csvFailed')}</ErrorNote>}
        {error !== null && <ErrorNote>{t('loadFailed')}</ErrorNote>}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Heading level={2}>{t('data.heatmap')}</Heading>
            <Tip label={t('data.tipLabel')}>{t('data.tip')}</Tip>
          </div>
          <div className="flex flex-wrap gap-4">
            <Segmented label={t('data.subjectLabel')} value={subject} onChange={setSubject} options={AREA_SUBJECTS.map((key) => ({ key, text: t(`data.subject.${key}`) }))} />
            <Segmented label={t('data.modeLabel')} value={mode} onChange={setMode} options={(['count', 'ratio'] as const).map((key) => ({ key, text: t(`data.mode.${key}`) }))} />
          </div>
        </div>
        {byBlock && (
          <div className="hidden min-h-[48px] flex-wrap items-center gap-6 md:flex">
            {data.block ? (
              <>
                <Button variant="quiet" onClick={() => open(null)}><LineIcon name="back" size={20} />{t('data.backToBlocks')}</Button>
                <SelectField hideLabel label={t('data.blockLabel')} value={data.block} onChange={(e) => open(e.target.value)}>
                  {JP_BLOCKS.filter((b) => blockPrefectures(b.key)).map((b) => <option key={b.key} value={b.key}>{blockName(b.key)}</option>)}
                </SelectField>
              </>
            ) : <span className="text-body text-mist">{t('data.blockHint')}</span>}
          </div>
        )}
        <HeatTable columns={wide} rows={rows} subject={data.subject} mode={mode} bars className={narrow ? undefined : 'hidden md:table'} />
        {!narrow && one && (
          <div className="flex flex-col gap-4 md:hidden">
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
            <HeatTable columns={[{ ...one, onOpen: undefined }, nation]} rows={rows} subject={data.subject} mode={mode} />
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-t border-line pt-2">
          {fewRows > 0 && (
            <span className="flex flex-wrap items-center gap-x-4 text-body">
              {!showFew && t('data.allFew', { count: fewRows })}
              <Button variant="quiet" onClick={() => setShowFew(!showFew)}>{showFew ? t('data.showLess') : t('data.showAll')}</Button>
            </span>
          )}
          <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 text-note text-ink-soft">
            {legend.map((key, i) => <li key={key} className="inline-flex items-center gap-2"><span aria-hidden className={cx('h-4 w-4', SWATCH[i])} />{t(`data.legend.${key}`)}</li>)}
            {mode === 'ratio' && <li>{t('data.legend.noRatio')}</li>}
          </ul>
        </div>
      </section>
    </>
  )
}

export default function CoordinatorStatsPage() {
  return <CoordinatorPage full>{(face) => <Stats face={face} />}</CoordinatorPage>
}
