'use client'

// コーディネーターのレポート(#212): 集計の画面で選んだ期間・範囲(?period&range&block&team)の件数を A4 の紙にし、端末の印刷の画面で紙か PDF にする。
// 使えるのは集計と同じで、契約の期間中の団体の、2段階認証を済ませた人だけ(API が断る)。作ったレポートはサーバーに残らない
import { useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ApiError, apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { MfaGate } from '@/components/app/MfaGate'
import { useSession } from '@/components/app/SessionProvider'
import { Button, ErrorNote, Lead, SectionLabel, Spinner } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { ReportSheet, type ReportPayload } from '@/components/coordinator/ReportSheet'
import { PrintHelp } from '@/components/support/PrintSheet'

function Report({ faceKey }: { faceKey: string }) {
  const t = useTranslations('support.coordinator')
  const params = useSearchParams()
  const query = new URLSearchParams({ face: faceKey, format: 'report' })
  for (const key of ['period', 'range', 'block', 'team']) { const value = params.get(key); if (value) query.set(key, value) }
  const url = `/api/support/coordinator/stats?${query}`
  const { refresh } = useSession()
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<ReportPayload>(url), [url]))
  if (error instanceof ApiError && error.code === 'MFA_REQUIRED') {
    return <><Lead>{t('data.mfaLead')}</Lead><MfaGate purpose="member" onVerified={async () => { await refresh(); await reload() }} /></>
  }
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  if (data.report.total === null) return <Lead>{t('data.report.tooFew')}</Lead>
  return (
    <>
      <Lead>{t('data.report.lead')}</Lead>
      <section className="flex flex-col gap-2">
        <SectionLabel>{t('data.report.preview')}</SectionLabel>
        <ReportSheet data={data} />
      </section>
      <div className="flex flex-col gap-2">
        <Button tone="support" variant="night" onClick={() => window.print()}>{t('data.report.print')}</Button>
        <div className="flex flex-col gap-2 text-note leading-[1.7] text-mist"><PrintHelp /></div>
      </div>
    </>
  )
}

export default function CoordinatorReportPage() {
  const t = useTranslations('support.coordinator')
  return <CoordinatorPage back="data" title={t('data.report.title')}>{(face) => <Report faceKey={face.key} />}</CoordinatorPage>
}
