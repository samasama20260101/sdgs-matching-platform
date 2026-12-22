'use client'

// コーディネーターの招待リンクを開いた団体に出す画面(#212)。ログインしていなくても読める。
// 申し込みは通常の支援団体の申し込みと同じで、招待の印だけを付けて渡す
import { use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { AppFrame } from '@/components/app/AppShell'
import { useSession } from '@/components/app/SessionProvider'
import { buttonClass, ErrorNote, Heading, Lead, NightBand, Spinner } from '@/components/app/ui'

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
            <p className="m-0 text-t14 leading-[1.8] text-on-night">{t('landing.body')}</p>
            <Link href={`/support/join?invite=${encodeURIComponent(token)}`} className={buttonClass('light')}>{t('landing.apply')}</Link>
          </NightBand>
          <Lead>{t('landing.next')}</Lead>
        </>
      ) : missing ? (
        <div className="flex flex-col gap-4">
          <Lead>{t('landing.expired')}</Lead>
          <Lead>{t('landing.applyAnyway')}</Lead>
          <Link href="/support/join" className={buttonClass('night')}>{t('landing.apply')}</Link>
        </div>
      ) : error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />}
    </AppFrame>
  )
}
