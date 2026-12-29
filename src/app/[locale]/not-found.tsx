// ページが見つからないとき(URL の誤り・なくなったお知らせなど)。404 を返し、入口へ戻る道を出す
import type { Metadata } from 'next'
import { useTranslations } from 'next-intl'
import { getTranslations } from 'next-intl/server'
import { AppHeader } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Footer } from '@/components/app/Footer'
import { Heading, Lead, Screen } from '@/components/app/ui'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common.trouble.notFound')
  return { title: t('metaTitle') }
}

export default function NotFound() {
  const t = useTranslations('common.trouble')
  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <Heading className="text-balance [word-break:auto-phrase]">{t('notFound.title')}</Heading>
          <Lead className="[word-break:auto-phrase]">{t('notFound.lead')}</Lead>
        </div>
        <ButtonLink href="/" variant="outline" className="justify-self-start">{t('toTop')}</ButtonLink>
      </main>
      <Footer />
    </Screen>
  )
}
