'use client'

// 相談がまだないときに、相談者のホームとやりとりに出すもの(#177。2026-11-28 に決めたキャンバスの「決定案」)。
// キャンバス: https://claude.ai/artifact/EHkSSxiUZ9AFBYvUD7MSsm 。相談が 1 件でもあれば出さない(常に出る説明文は #170 で減らした)
// 団体とお知らせはサーバーで読んで渡す(公開の一覧と同じ決まりのものだけ)
import type { ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { Facts, Heading, Lead, RowArrow, Rows } from '@/components/app/ui'
import { NamiaGlow } from '@/components/app/NamiaGlow'
import { homeSupporterTiles } from '@/lib/domain/emptyStates'
import { SupporterAvatar } from '@/components/supporters/SupporterAvatar'
import type { OrgKind } from '@/lib/domain/orgKind'
import type { NewsCategory } from '@/lib/constants/news'
import { formatNewsDate } from '@/lib/news/format'
import { ButtonLink } from '@/components/app/ButtonLink'

export type EmptyStateSupporter = {
  id: string
  name: string
  type: OrgKind
  photoUrl: string | null
  nationwide: boolean
  areas: { region_code: string; name_local: string; name_en: string }[]
}

export type EmptyStateNews = { id: string; title: string; category: NewsCategory; publishedAt: string }

const STEPS = [1, 2, 3] as const

// 相談すると、こう進みます(3 段)
export function HowItGoes() {
  const t = useTranslations('app.home.flow')
  return (
    <section aria-labelledby="home-flow-title" className="flex flex-col gap-4">
      <h2 id="home-flow-title" className="m-0 text-lead font-bold leading-[1.6]">{t('title')}</h2>
      <ol className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
        {STEPS.map((n) => (
          <li key={n} className="flex items-baseline gap-4 py-4">
            <span aria-hidden className="w-6 shrink-0 text-title font-light leading-none tabular-nums text-night">{n}</span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-body font-bold">{t(`step${n}`)}</span>
              <span className="text-balance text-note leading-[1.7] text-mist [word-break:auto-phrase]">{t(`step${n}Note`)}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

// 相談を受けている支援団体(見ている人の地域を先に 2 つ)。写真がない団体は頭文字(#178)
export function SupporterTiles({ supporters, regionCode }: { supporters: EmptyStateSupporter[]; regionCode: string | null }) {
  const t = useTranslations('app.home.empty')
  const tList = useTranslations('app.supporters')
  const tType = useTranslations('common.supporterType')
  const locale = useLocale()
  const tiles = homeSupporterTiles(supporters, regionCode)
  if (tiles.length === 0) return null
  const areaOf = (s: EmptyStateSupporter) => {
    if (s.nationwide) return tList('nationwide')
    const first = s.areas[0]
    if (!first) return null
    const name = locale === 'ja' ? first.name_local : first.name_en
    return s.areas.length > 1 ? `${name} ${tList('othersSuffix', { count: s.areas.length - 1 })}` : name
  }
  return (
    <section aria-labelledby="home-supporters-title" className="flex flex-col gap-2">
      <SectionHead id="home-supporters-title" title={t('supporters')}><ButtonLink href="/supporters" variant="quiet">{t('seeAll')}</ButtonLink></SectionHead>
      <Rows>
        {tiles.map((s) => {
          const area = areaOf(s)
          return (
            <li key={s.id}>
              <Link href={`/supporters/${s.id}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
                <SupporterAvatar name={s.name} photoUrl={s.photoUrl} />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-body font-bold">{s.name}</span>
                  <Facts><span>{tType(s.type)}</span>{area && <span>{area}</span>}</Facts>
                </span>
                <RowArrow />
              </Link>
            </li>
          )
        })}
      </Rows>
    </section>
  )
}

// まとまりの名前と、右端の「すべて見る」
function SectionHead({ id, title, children }: { id: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <h2 id={id} className="m-0 text-lead font-bold leading-[1.6]">{title}</h2>
      {children}
    </div>
  )
}

function MoreNewsLink() {
  const t = useTranslations('app.home.empty')
  return <ButtonLink href="/news" variant="quiet" className="justify-self-start">{t('moreNews')}</ButtonLink>
}

// お知らせの 1 行
function NewsRow({ news, category }: { news: EmptyStateNews; category?: string }) {
  const locale = useLocale()
  return (
    <li>
      <Link href={`/news/${news.id}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-body font-bold leading-[1.6]">{news.title}</span>
          <Facts>{category && <span>{category}</span>}<time dateTime={news.publishedAt}>{formatNewsDate(news.publishedAt, locale)}</time></Facts>
        </span>
        <RowArrow />
      </Link>
    </li>
  )
}

// お知らせ(新しい順に 2 件)と「お知らせをもっと見る」
export function NewsPreview({ news }: { news: EmptyStateNews[] }) {
  const t = useTranslations('app.home.empty')
  if (news.length === 0) return null
  return (
    <section aria-labelledby="home-news-title" className="flex flex-col gap-2">
      <SectionHead id="home-news-title" title={t('news')}><MoreNewsLink /></SectionHead>
      <Rows>{news.map((n) => <NewsRow key={n.id} news={n} />)}</Rows>
    </section>
  )
}

// やりとり: 支援中・解決した相談がないとき。ナミアの絵、相談を書く、支援の現場から(新しいインタビュー)
export function EmptyTalk({ interview }: { interview: EmptyStateNews | null }) {
  const t = useTranslations('consult.talk.emptyState')
  const tHome = useTranslations('app.home')
  const tCategory = useTranslations('landing.news.category')
  return (
    <>
      <section className="flex flex-col items-start gap-6">
        <NamiaGlow size={104} alt={t('namiaAlt')} />
        <div className="flex flex-col gap-2">
          <Heading level={3} size={2}>{t('title')}</Heading>
          <Lead>{t('body')}</Lead>
        </div>
        <ButtonLink href="/consult/new" variant="night">{tHome('write')}</ButtonLink>
      </section>
      {interview && (
        <section aria-labelledby="talk-field-title" className="flex flex-col gap-2">
          <SectionHead id="talk-field-title" title={t('field')} />
          <Rows><NewsRow news={interview} category={tCategory(interview.category)} /></Rows>
        </section>
      )}
      <MoreNewsLink />
    </>
  )
}
