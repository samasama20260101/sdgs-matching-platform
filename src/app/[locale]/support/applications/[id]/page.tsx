'use client'

// 支える｜自分の応募 1 件(#242)。今の状態・団体に伝えた内容(渡した写し。プライバシーポリシー 第9条2項)・取り下げ・参加が決まったあとのやりとり
import { use, useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Button, ErrorNote, Heading, Opened, Spinner } from '@/components/app/ui'
import { BackLink, FormSection } from '@/components/support/formParts'
import { FactTable, RecruitmentFacts, useCopyRows } from '@/components/support/recruit'
import { RecruitmentThread } from '@/components/support/RecruitmentThread'
import type { ApplicationView } from '@/lib/domain/recruitment'
import type { RecruitmentItem, SharedCopy } from '@/lib/server/recruitments'

type Mine = { id: string; view: ApplicationView; canWithdraw: boolean; canCancel: boolean; talk: boolean; erased: boolean; shared: SharedCopy; photo: boolean; recruitment: Omit<RecruitmentItem, 'taken'> }

function Application({ id }: { id: string }) {
  const t = useTranslations('support.recruit')
  const copyRows = useCopyRows()
  const path = `/api/support/recruit-applications/${id}`
  const load = useCallback(() => apiFetch<Mine>(path), [path])
  const { data, error: loadError, reload } = useLoad(load)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!data) return loadError ? <ErrorNote>{loadError instanceof ApiError && loadError.status === 404 ? t('notFound') : t('loadFailed')}</ErrorNote> : <Spinner />
  const leave = async (action: 'WITHDRAW' | 'CANCEL') => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(path, { method: 'PATCH', json: { action } })
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? t('errors.CHANGED') : t('leaveFailed'))
    }
    setAsking(false)
    await reload()
    setBusy(false)
  }
  return (
    <>
      <div className="flex flex-col gap-1">
        <Heading sentence size={2}>{data.recruitment.title}</Heading>
        <span className="text-body text-mist">{data.recruitment.organizationName}</span>
      </div>
      <p role="status" className={data.view === 'CONFIRMED' || data.view === 'ATTENDED' ? 'm-0 rounded-tool bg-leaf-soft px-4 py-3 text-lead font-bold text-leaf-ink' : 'm-0 rounded-tool bg-kinari px-4 py-3 text-lead font-bold'}>{t(`view.${data.view}`)}</p>
      {(data.view === 'ABSENT' || data.view === 'REVOKED') && <ButtonLink href="/contact" variant="quiet" className="justify-self-start">{t('mine.wrong')}</ButtonLink>}
      <ErrorNote>{error}</ErrorNote>
      <RecruitmentFacts r={data.recruitment} people={false} />
      {data.erased && <p className="m-0 text-body leading-[1.7] text-mist">{t('mine.erased')}</p>}
      {data.talk && <FormSection label={t('talk.title')}><RecruitmentThread applicationId={id} /></FormSection>}
      {data.shared.name !== null && (
        <FormSection label={t('mine.shared')}>
          <FactTable rows={[[t('shared.name'), data.shared.name], [t('shared.photo'), data.photo && t('shared.photoNow')], ...copyRows(data.shared)]} />
        </FormSection>
      )}
      {(data.canWithdraw || data.canCancel) && !asking && <Button variant="outline" onClick={() => setAsking(true)}>{data.canWithdraw ? t('mine.withdraw') : t('mine.cancel')}</Button>}
      {(data.canWithdraw || data.canCancel) && asking && (
        <Opened label={data.canWithdraw ? t('mine.withdraw') : t('mine.cancel')} className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <p className="m-0 text-body leading-[1.7]">{data.canWithdraw ? t('mine.withdrawNote') : t('mine.cancelNote')}</p>
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>{t('back')}</Button>
            <Button variant="danger" disabled={busy} onClick={() => void leave(data.canWithdraw ? 'WITHDRAW' : 'CANCEL')}>{data.canWithdraw ? t('mine.withdrawDo') : t('mine.cancelDo')}</Button>
          </div>
        </Opened>
      )}
    </>
  )
}

export default function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations('support.recruit')
  return <RequireMe>{() => <AppFrame tone="support"><BackLink href="/support/applications">{t('mine.title')}</BackLink><Application id={id} /></AppFrame>}</RequireMe>
}
