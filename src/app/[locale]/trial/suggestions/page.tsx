// 提案の見本。相談を届けると、どんな相談先が出るかを、登録しなくても見られるようにする。
// 相談も相談先も決まった架空の文で、API・DB・AI を呼ばない(AGENTS.md の体験ページの決まり)
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { SuggestionSample } from '@/components/consult/SuggestionSample'
import { isAppLocale } from '@/i18n/routing'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale: isAppLocale(locale) ? locale : 'ja', namespace: 'consult.trial.suggestions' })
  const title = `${t('metaTitle')} | 明日もsamasama`
  const description = t('metaDescription')
  return {
    title,
    description,
    openGraph: { type: 'website', title, description, siteName: '明日もsamasama', images: [{ url: '/og-image.png', width: 1200, height: 630, alt: '明日もsamasama - SDGs Match Platform' }] },
    twitter: { card: 'summary_large_image', title, description, images: ['/og-image.png'] },
  }
}

export default function TrialSuggestionsPage() {
  return <SuggestionSample />
}
