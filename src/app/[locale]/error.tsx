'use client'

// どの画面でも、作るときに誤りが出たらここに来る。layout そのものの誤りは app/global-error.tsx
import { useLocale, useTranslations } from 'next-intl'
import { ErrorScreen } from '@/components/app/ErrorScreen'
import { withLocalePath } from '@/i18n/routing'

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations('common.trouble')
  const locale = useLocale()
  return <ErrorScreen text={{ title: t('error.title'), lead: t('error.lead'), retry: t('error.retry'), toTop: t('toTop') }} top={withLocalePath(locale, '') || '/'} onRetry={retry} />
}
