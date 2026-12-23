'use client'

// コーディネーターの招待リンクを開いた団体に出す画面(#212)。ログインしていなくても読める。
// 申し込みは通常の支援団体の申し込みと同じで、招待の印だけを付けて渡す
import { use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { useSession } from '@/components/app/SessionProvider'
import { ErrorNote, Heading, Lead, NightBand, Spinner } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const t = useTranslations('support.coordinator')
  const { state } = useSession()
  const { data, error } = useLoad(useCallback(() => apiFetch<{ organizationName: string }>(`/api/public/invites/${encodeURIComponent(token)}`), [token]))
  const missing = error instanceof ApiError && error.status === 404
  return (
    <AppFrame tone="support" tabs={state.status === 'ready'}>
      {data ? (
        <>
          <NightBand>
            <Heading size={2} className="text-balance [word-break:auto-phrase]">{t('landing.title', { org: data.organizationName })}</Heading>
            <p className="m-0 text-body leading-[1.8] text-on-night">{t('landing.body')}</p>
            <ButtonLink href={`/support/join?invite=${encodeURIComponent(token)}`} variant="light">{t('landing.apply')}</ButtonLink>
          </NightBand>
          <Lead>{t('landing.next')}</Lead>
        </>
      ) : missing ? (
        <div className="flex flex-col gap-4">
          <Lead>{t('landing.expired')}</Lead>
          <Lead>{t('landing.applyAnyway')}</Lead>
          <ButtonLink href="/support/join" variant="night">{t('landing.apply')}</ButtonLink>
        </div>
      ) : error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />}
    </AppFrame>
  )
}
