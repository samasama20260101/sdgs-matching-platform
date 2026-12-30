// お知らせ一覧(公開中のみ)。サーバーで DB を直接読む(設計: docs/news_section_design.md §2.4)。
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/navigation'
import { DocShell, DocTitle } from '@/components/app/DocShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Facts, RowArrow, Rows, SectionLabel } from '@/components/app/ui'
import { NEWS_LIST_MAX, NEWS_LIST_PAGE_CAP, type NewsPostPublic } from '@/lib/constants/news'
import { formatNewsDate, formatNewsYear } from '@/lib/news/format'
import { getPublishedNews } from '@/lib/news/queries'

export const dynamic = 'force-dynamic'

// 公開日(日本時間)の年でまとめる。入力は新しい順なので、年も新しい順に並ぶ
function groupByYear(posts: NewsPostPublic[], locale: string) {
  const groups: { year: string; posts: NewsPostPublic[] }[] = []
  for (const post of posts) {
    const year = formatNewsYear(post.published_at, locale)
    const last = groups[groups.length - 1]
    if (last && last.year === year) last.posts.push(post)
    else groups.push({ year, posts: [post] })
  }
  return groups
}

type PageProps = { params: Promise<{ locale: string }>; searchParams: Promise<{ show?: string }> }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'landing.news' })
  return { title: t('metaTitle') }
}

export default async function NewsListPage({ params, searchParams }: PageProps) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'landing.news' })
  // 最初は 50 件。「次の 50 件を見る」で ?show=100, 150… と広げる(古い記事も一覧からたどれるように)
  const requested = Number((await searchParams).show)
  const show = Number.isFinite(requested) && requested > NEWS_LIST_MAX
    ? Math.min(Math.ceil(requested / NEWS_LIST_MAX) * NEWS_LIST_MAX, NEWS_LIST_PAGE_CAP)
    : NEWS_LIST_MAX
  const fetched = await getPublishedNews(show + 1, NEWS_LIST_PAGE_CAP + 1)
  const hasMore = fetched.length > show
  const posts = fetched.slice(0, show)

  return (
    <DocShell jaOnly>
      <DocTitle title={t('listTitle')} note={t('listLead')} />

      {posts.length === 0 ? (
        <p className="m-0 text-body text-mist">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-8">
          {groupByYear(posts, locale).map((group) => (
            <section key={group.year} className="flex flex-col gap-4">
              <SectionLabel>{group.year}</SectionLabel>
              <Rows>
                {group.posts.map((post) => (
                  <li key={post.id}>
                    <Link href={`/news/${post.id}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="wrap-anywhere text-body font-bold leading-[1.6]">{post.title}</span>
                        <Facts>
                          <time dateTime={post.published_at}>{formatNewsDate(post.published_at, locale)}</time>
                          <span>{t(`category.${post.category}`)}</span>
                        </Facts>
                      </span>
                      <RowArrow />
                    </Link>
                  </li>
                ))}
              </Rows>
            </section>
          ))}
          {hasMore && (
            <ButtonLink href={`/news?show=${show + NEWS_LIST_MAX}`} scroll={false} variant="outline">{t('more', { count: NEWS_LIST_MAX })}</ButtonLink>
          )}
        </div>
      )}
    </DocShell>
  )
}
