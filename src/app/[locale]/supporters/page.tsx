// 支え手と団体(公開・ログイン不要)。サーバーで読み、載せる決まりと集計は src/lib/server/publicSupporters.ts の 1 か所だけ。
// 見ている人の地域を先に並べるのと種類の絞り込みは、ブラウザ側(SupporterList)で行う
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { ButtonLink } from '@/components/app/ButtonLink'
import { ErrorNote, Heading, Lead, Screen, SectionLabel } from '@/components/app/ui'
import { SupporterList, type SupporterCardData } from '@/components/supporters/SupporterList'
import { listPublicSupporters } from '@/lib/server/publicSupporters'

export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'app.supporters' })
  return { title: `${t('title')} | 明日もsamasama`, description: t('lead') }
}

export default async function SupportersPage({ params }: PageProps) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'app.supporters' })

  let supporters: SupporterCardData[] | null = null
  try {
    supporters = (await listPublicSupporters({ limit: 100 })).map((s) => ({
      id: s.id,
      name: s.name,
      photoUrl: s.photoUrl,
      type: s.supporterType,
      nationwide: s.nationwide,
      areas: s.areas.map((a) => ({ region_code: a.region_code, name_local: a.name_local, name_en: a.name_en })),
      resolvedCount: s.resolvedCount,
      thanksCount: s.badgeCount,
    }))
  } catch (error) {
    console.error('[supporters]', error)
  }

  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="flex flex-col gap-2">
          <Heading>{t('title')}</Heading>
          <Lead>
            {t('lead')}
            {supporters && supporters.length > 0 && <span className="block">{t('count', { count: supporters.length })}</span>}
          </Lead>
        </div>

        {supporters ? <SupporterList supporters={supporters} /> : <ErrorNote>{t('loadFailed')}</ErrorNote>}

        <ButtonLink href="/consult/new">{t('consultCta')}</ButtonLink>

        <section className="flex flex-col gap-4 border-t border-line pt-8">
          <div className="flex flex-col gap-1">
            <SectionLabel>{t('joinTitle')}</SectionLabel>
            <Lead>{t('joinBody')}</Lead>
          </div>
          <ButtonLink href="/support/join" variant="outline">{t('joinCta')}</ButtonLink>
        </section>
      </main>
      <Footer />
    </Screen>
  )
}
