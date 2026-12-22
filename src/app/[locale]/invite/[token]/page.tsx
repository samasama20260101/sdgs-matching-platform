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
import { Card, ErrorNote, Heading, Lead, Spinner } from '@/components/app/ui'

const applyLink = 'flex min-h-[52px] items-center justify-center rounded-tool bg-night px-4 text-t15 font-bold btn-track text-white no-underline'

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const t = useTranslations('support.coordinator')
  const { state } = useSession()
  const { data, error } = useLoad(useCallback(() => apiFetch<{ organizationName: string }>(`/api/public/invites/${encodeURIComponent(token)}`), [token]))
  const missing = error instanceof ApiError && error.status === 404
  return (
    <AppFrame tone="support" tabs={state.status === 'ready'}>
      {data ? (
        <Card tone="support" className="flex flex-col gap-4 p-5">
          <Heading level={2}>{t('landing.title', { org: data.organizationName })}</Heading>
          <Lead>{t('landing.body')}</Lead>
          <Link href={`/support/join?invite=${encodeURIComponent(token)}`} className={applyLink}>{t('landing.apply')}</Link>
          <Lead>{t('landing.next')}</Lead>
        </Card>
      ) : missing ? (
        <Card tone="support" className="flex flex-col gap-4 p-5">
          <Lead>{t('landing.expired')}</Lead>
          <Lead>{t('landing.applyAnyway')}</Lead>
          <Link href="/support/join" className={applyLink}>{t('landing.apply')}</Link>
        </Card>
      ) : error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />}
    </AppFrame>
  )
}
