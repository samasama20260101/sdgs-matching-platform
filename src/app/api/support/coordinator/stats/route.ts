// コーディネーターの画面「集計」(#212)。?face&team&period=month|quarter|year&range=all|mine&block=<地方>&subject=PERSON|COMPANY|COMMUNITY&format=csv|report
// 機微・18歳未満の相談も数に入るので、2段階認証がまだの人には返さない(CSV も)。出すのは、5 件未満を伏せた件数だけ。相談ごとの行は出さない。CSV とレポートを出したことは監査ログに残す(件数は残さない)
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { todayInTokyo } from '@/lib/domain/age'
import { opensSensitive } from '@/lib/domain/visibility'
import { AREA_SUBJECTS, isAreaSubject } from '@/lib/domain/supportAreas'
import { SUPPORT_AREA_LABELS_JA } from '@/lib/constants/supportAreas.generated'
import { columnTotals, csvRows, heatmap, periodStart, reportData, STATS_PERIODS, summarize, toCsv, type SafeCount, type StatsPeriod } from '@/lib/domain/coordinatorStats'
import { loadTeams, requireCoordinator, teamFor } from '@/lib/server/coordinator'
import { loadStatsCases, statsLayout, type StatsColumnLabel, type StatsRange } from '@/lib/server/coordinatorStats'
import { requireMfaForSensitive } from '@/lib/server/mfaPolicy'
import { caseBlockedResponse } from '@/lib/server/supportAuth'

const BLOCK_JA: Record<string, string> = { hokkaido: '北海道', tohoku: '東北', kanto: '関東', chubu: '中部', kinki: '近畿', chugoku: '中国', shikoku: '四国', kyushu: '九州・沖縄' }
const SUBJECT_JA = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域' } as const

const columnJa = (l: StatsColumnLabel) => (l.kind === 'nation' ? '全国' : l.kind === 'block' ? BLOCK_JA[l.key] ?? l.key : l.name?.local ?? l.key)
const safe = (n: SafeCount) => (n === null ? '5件未満' : n)

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const ctx = await requireCoordinator(request, params.get('face'))
  if ('response' in ctx) return ctx.response
  if (!opensSensitive(ctx.rf.face, requireMfaForSensitive())) return caseBlockedResponse({ role: 'BLOCKED', reason: 'MFA' })
  try {
    const teams = (await loadTeams([ctx.organizationId])).get(ctx.organizationId) ?? []
    const teamParam = params.get('team')
    const team = teamFor(teams, ctx.userId, teamParam && isUuid(teamParam) ? teamParam : null)
    if (!team) return NextResponse.json({ error: '担当が決まっていません', code: 'NO_ASSIGNMENT' }, { status: 409 })
    const periodParam = params.get('period') as StatsPeriod | null
    const period = periodParam && STATS_PERIODS.includes(periodParam) ? periodParam : 'year'
    const range: StatsRange = params.get('range') === 'mine' ? 'mine' : 'all'
    const subjectParam = params.get('subject')
    const subject = isAreaSubject(subjectParam) ? subjectParam : 'PERSON'
    const today = todayInTokyo()
    const start = periodStart(period, today)
    const [cases, { columns, labels, within, block }] = await Promise.all([loadStatsCases(start.iso), statsLayout(team, range, params.get('block'))])

    if (params.get('format') === 'csv') {
      const byKey = new Map(labels.map((l) => [l.key, columnJa(l)]))
      const rows = csvRows(cases, AREA_SUBJECTS, columns).map((r) => [
        start.day, today, byKey.get(r.column) ?? r.column, SUBJECT_JA[r.subject], (SUPPORT_AREA_LABELS_JA[r.subject] as Record<number, string>)[r.goal] ?? r.goal, safe(r.cases), r.percent ?? '—', safe(r.offered), safe(r.resolved),
      ])
      await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.stats_csv', target_table: 'cases', metadata: { period, range, block, team_id: team.id } })
      return new Response(toCsv(['開始日', '終了日', '地域', '相談者の種類', '社会課題', '届いた相談', '割合(%)', '申し出があった相談', '解決した相談'], rows), {
        headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="samasama-${start.day}-${today}.csv"`, 'cache-control': 'no-store' },
      })
    }
    if (params.get('format') === 'report') {
      // 紙に載せる列。市区町村の団体は、自分の市 ⊂ 同じ都道府県(全国は範囲の全体と同じ)。範囲が自分の市だけなら、列は要らない
      const nested = team.municipalityCode !== null
      const shown = labels.flatMap((label, i) => (nested && (range === 'mine' || label.kind === 'nation') ? [] : [{ label, column: columns[i] }]))
      const report = reportData(cases.filter(within), shown.map((x) => x.column), nested)
      await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.report', target_table: 'cases', metadata: { period, range, block, team_id: team.id } })
      return NextResponse.json({
        organizationName: ctx.rf.label,
        period: { from: start.day, to: today },
        // 範囲の名前: 自分の市だけなら市の名前(own)、地方なら地方の名前(block)、ほかは全国か担当地域
        range, block, own: nested && range === 'mine' ? labels[0] : null,
        columns: shown.map((x) => x.label),
        report,
      }, { headers: { 'cache-control': 'no-store' } })
    }
    return NextResponse.json({
      organizationName: ctx.rf.label,
      period: { key: period, from: start.day, to: today },
      range,
      // 都道府県ごとの表にしている地方(地方ごとの表なら null)
      block,
      subject,
      // 担当の地域に絞れるか(担当が全国・社会課題だけなら絞れない)
      canNarrow: team.municipalityCode !== null || team.regionCodes.length > 0,
      columns: labels,
      summary: summarize(cases.filter(within)),
      totals: columnTotals(cases, subject, columns),
      rows: heatmap(cases, subject, columns),
    })
  } catch (e) {
    console.error('[api/support/coordinator/stats]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
