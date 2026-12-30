'use client'

// 知る: お知らせの一覧。社会課題の地図・指標のページは段階2(キャンバス盤 40・41)。準備中の案内は出さない
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { formatNewsDate } from '@/lib/news/format'
import { AppFrame } from './AppShell'
import { Heading, RowArrow, Rows, SectionLabel } from './ui'

export function LearnView({ title, news }: { title: string; news: { id: string; title: string; publishedAt: string | null }[] }) {
  const t = useTranslations('app.learn')
  const locale = useLocale()
  return (
    <AppFrame>
      <Heading>{title}</Heading>
      <section className="flex flex-col gap-4">
        <SectionLabel>{t('news')}</SectionLabel>
        {news.length === 0 ? <p className="m-0 text-body text-mist">{t('noNews')}</p> : (
          <Rows>
            {news.map((n) => (
              <li key={n.id}>
                <Link href={`/news/${n.id}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-body font-bold leading-[1.6]">{n.title}</span>
                    <span className="text-note text-mist">{formatNewsDate(n.publishedAt, locale)}</span>
                  </span>
                  <RowArrow />
                </Link>
              </li>
            ))}
          </Rows>
        )}
      </section>
    </AppFrame>
  )
}
