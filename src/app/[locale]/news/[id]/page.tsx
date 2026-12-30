// お知らせ記事(公開中のみ)。サーバーで DB を直接読み、generateMetadata で記事名を <title> と OGP に出す。
import type { Metadata } from 'next'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { DocShell } from '@/components/app/DocShell'
import { LineIcon } from '@/components/app/LineIcon'
import { ButtonLink, ButtonAnchor } from '@/components/app/ButtonLink'
import { Facts, Heading } from '@/components/app/ui'
import { NewsBody } from '@/components/news/NewsBody'
import { LinkPreviewCard } from '@/components/news/LinkPreviewCard'
import { isUuid } from '@/lib/api/validation'
import { formatNewsDate } from '@/lib/news/format'
import { getPublishedNewsById } from '@/lib/news/queries'

export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ locale: string; id: string }> }

// generateMetadata と本体で同じ id を二度読まないようにリクエスト内でキャッシュする
const loadPost = cache(async (id: string) => (isUuid(id) ? getPublishedNewsById(id) : null))

function hostnameOf(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function summarize(body: string) {
  return body.replace(/^## .*$/gm, '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, id } = await params
  const t = await getTranslations({ locale, namespace: 'landing.news' })
  const post = await loadPost(id)
  if (!post) return { title: t('metaTitle'), robots: { index: false, follow: false } }
  const description = summarize(post.body) || undefined
  // タイトル入りの共有用画像。更新日時を付けて、タイトルを直したら別の画像として読み直されるようにする
  const image = {
    url: `/api/public/news/${post.id}/og?v=${new Date(post.updated_at).getTime()}`,
    width: 1200,
    height: 630,
    alt: post.title,
  }
  return {
    title: `${post.title} | 明日もsamasama`,
    description,
    openGraph: {
      type: 'article',
      title: post.title,
      description,
      siteName: '明日もsamasama',
      publishedTime: post.published_at,
      images: [image],
    },
    twitter: { card: 'summary_large_image', title: post.title, description, images: [image] },
  }
}

export default async function NewsArticlePage({ params }: PageProps) {
  const { locale, id } = await params
  const post = await loadPost(id)
  if (!post) notFound()
  const t = await getTranslations({ locale, namespace: 'landing.news' })

  return (
    <DocShell jaOnly>
      <article className="flex flex-col gap-8">
        <div className="flex flex-col gap-2">
          <ButtonLink href="/news" variant="quiet" className="self-start">{t('backToList')}</ButtonLink>
          <Heading className="wrap-anywhere">{post.title}</Heading>
          <Facts>
            <time dateTime={post.published_at}>{formatNewsDate(post.published_at, locale)}</time>
            <span>{t(`category.${post.category}`)}</span>
          </Facts>
        </div>

        {post.body && <NewsBody body={post.body} postId={post.id} />}

        {post.external_url && (
          <div className="flex flex-col gap-4">
            {/* 飛び先の OGP カード(画像・タイトル)を先に見せて、ボタンで外へ出る */}
            <LinkPreviewCard url={post.external_url} postId={post.id} />
            <div className="flex flex-col gap-2">
              <ButtonAnchor href={post.external_url} target="_blank" rel="noopener noreferrer">
                {t('external')}<LineIcon name="external" size={20} className="shrink-0" />
              </ButtonAnchor>
              {/* 飛び先のドメインを添えて、どこへ行くのか分かるようにする(見知らぬサイトへ突然飛ばさない) */}
              <span className="wrap-anywhere text-note text-mist">{t('externalHost', { host: hostnameOf(post.external_url) })}</span>
            </div>
          </div>
        )}
      </article>
    </DocShell>
  )
}
