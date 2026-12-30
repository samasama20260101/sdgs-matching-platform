// 公開をやめた・もともと無い・形の違う URL のどれでも、この画面を出す(どれなのかは書かない)
import { useTranslations } from 'next-intl'
import { AppHeader } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Footer } from '@/components/app/Footer'
import { Heading, Lead, Screen } from '@/components/app/ui'

export default function RecordNotFound() {
  const t = useTranslations('support.record')
  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <Heading className="text-balance [word-break:auto-phrase]">{t('notFoundTitle')}</Heading>
          <Lead>{t('notFoundLead')}</Lead>
        </div>
        <ButtonLink href="/" variant="outline" className="self-start">{t('toTop')}</ButtonLink>
      </main>
      <Footer />
    </Screen>
  )
}
