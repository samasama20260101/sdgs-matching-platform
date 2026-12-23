// 団体のページが見つからないとき(載せるのをやめた団体・URL の誤り)。404 を返し、一覧へ戻る道を出す
import { getTranslations } from 'next-intl/server'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Heading, Lead, Screen } from '@/components/app/ui'

export default async function SupporterNotFound() {
  const t = await getTranslations('app.supporters.detail')
  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <Heading size={2}>{t('notFoundTitle')}</Heading>
          <Lead>{t('notFoundLead')}</Lead>
        </div>
        <ButtonLink href="/supporters" variant="outline">{t('backToList')}</ButtonLink>
      </main>
      <Footer />
    </Screen>
  )
}
