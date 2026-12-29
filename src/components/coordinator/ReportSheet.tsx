'use client'

// コーディネーターのレポートの紙(A4)。載せる数は API(coordinatorStats.ts の reportData)が決め、画面では計算しない。null は「—」
import { useLocale, useTranslations } from 'next-intl'
import { PrintSheet } from '@/components/support/PrintSheet'
import { STATS_STATES, type SafeCount, type StatsReport, type StatsState } from '@/lib/domain/coordinatorStats'
import { AREA_SUBJECTS } from '@/lib/domain/supportAreas'
import type { StatsColumnLabel, StatsRange } from '@/lib/server/coordinatorStats'
import { columnLabel, dayText } from './parts'

export type ReportPayload = {
  organizationName: string
  period: { from: string; to: string }
  range: StatsRange
  block: string | null
  own: StatsColumnLabel | null
  columns: StatsColumnLabel[]
  report: StatsReport
}

const cell = (n: SafeCount) => n ?? '—'

export function ReportSheet({ data }: { data: ReportPayload }) {
  const t = useTranslations('support.coordinator')
  const tSdgs = useTranslations('sdgs')
  const locale = useLocale()
  const { report, columns, period } = data
  const range = data.own ? columnLabel(data.own, t, locale) : data.block ? t(`data.block.${data.block}`) : t(`data.range.${data.range}`)
  // 紙だけを読む人に、何の申し出かが分かるように書く
  const stateText = (s: StatsState) => (s === 'waiting' || s === 'offered' ? t(`data.report.${s}`) : t(`data.summary.${s}`))
  // 市区町村の団体の列は、自分の市を含む都道府県
  const inside = columns.find((c) => c.kind === 'municipality')
  const regionText = (c: StatsColumnLabel) => (inside && c !== inside ? t('data.report.including', { place: columnLabel(c, t, locale), inside: columnLabel(inside, t, locale) }) : columnLabel(c, t, locale))
  const subjects = AREA_SUBJECTS.map((key) => ({ key, ...report.subjects[key] }))
  return (
    <PrintSheet note={t('data.report.createdOn', { date: dayText(period.to, locale) })}>
      <h2>{t('data.report.sheetTitle')}</h2>
      <p className="report-intro">{t('data.report.intro')}</p>
      <table className="report-facts">
        <tbody>
          <tr><th scope="row">{t('data.report.organization')}</th><td>{data.organizationName}</td></tr>
          <tr><th scope="row">{t('data.report.period')}</th><td>{t('data.report.periodValue', { from: dayText(period.from, locale), to: dayText(period.to, locale) })}</td></tr>
          <tr><th scope="row">{t('data.report.range')}</th><td>{range}</td></tr>
        </tbody>
      </table>
      <section>
        <h3>{t('data.report.states')}</h3>
        <table className="report-counts">
          <thead><tr><th scope="col">{t('data.report.total')}</th>{STATS_STATES.map((s) => <th key={s} scope="col">{stateText(s)}</th>)}</tr></thead>
          <tbody><tr><td className="report-total">{cell(report.total)}</td>{STATS_STATES.map((s) => <td key={s}>{cell(report.states[s])}</td>)}</tr></tbody>
        </table>
      </section>
      <section>
        <h3>{t('data.report.regions')}</h3>
        <table className="report-counts report-named">
          <thead><tr><th scope="col">{t('data.report.region')}</th>{subjects.map((s) => <th key={s.key} scope="col">{t(`data.report.from.${s.key}`)}</th>)}</tr></thead>
          <tbody>
            <tr><th scope="row">{t('data.report.whole')}</th>{subjects.map((s) => <td key={s.key} className="report-total">{cell(s.total)}</td>)}</tr>
            {columns.map((c, i) => <tr key={c.key}><th scope="row">{regionText(c)}</th>{subjects.map((s) => <td key={s.key}>{cell(s.cells[i])}</td>)}</tr>)}
          </tbody>
        </table>
      </section>
      <section>
        <h3>{t('data.report.issues')}</h3>
        <div className="report-issues">
          {subjects.map((s) => (
            <table key={s.key}>
              <thead><tr><th scope="colgroup" colSpan={2}>{t(`data.report.from.${s.key}`)}</th></tr></thead>
              <tbody>
                {s.issues.map((x) => <tr key={x.goal}><th scope="row">{tSdgs(`area.${s.key}.${x.goal}`)}</th><td>{x.count}</td></tr>)}
                {s.hidden && <tr><td colSpan={2} className="report-others">{t('data.report.others')}</td></tr>}
              </tbody>
            </table>
          ))}
        </div>
      </section>
      <section className="report-notes">
        <h3>{t('data.report.notes')}</h3>
        <ul>
          <li>{t('data.report.hiddenNote')}</li>
          <li>{t('data.report.stateNote')}</li>
          <li>{t('data.report.issueNote')}</li>
          {columns.length > 0 && !inside && <li>{t('data.report.regionNote')}</li>}
        </ul>
      </section>
    </PrintSheet>
  )
}
