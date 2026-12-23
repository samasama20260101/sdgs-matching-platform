'use client'

// 相談する｜ホーム(盤 13 の前、#219): 一番上の黄色の枠に「あなたの番」(届いた申し出・返事)、その下に相談を書く入口と、ほかの相談の「いま」
// (画面の見直し 所見 7)。返す番がないときは、紺の面に相談を書く入口を出す。
// 相談がまだない人には、相談の進み方・相談を受けている支援団体・お知らせを出す(#177)
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { LockedCases } from '@/components/consult/LockedCases'
import { MyCases, useMyCaseTitle, type MyCaseItem } from '@/components/consult/MyCases'
import { cx, Heading, NightBand, spacingOf, Spinner } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { TurnFrame, type TurnItem } from '@/components/app/TurnBand'
import { consulteeTurn } from '@/lib/domain/talk'
import { HowItGoes, NewsPreview, SupporterTiles, type EmptyStateNews, type EmptyStateSupporter } from '@/components/consult/EmptyStates'


function WriteLinks({ onNight = false }: { onNight?: boolean }) {
  const t = useTranslations('app.home')
  const link = (text: string) => cx('inline-flex min-h-[44px] items-center text-body underline underline-offset-4', spacingOf(text), onNight ? 'text-white' : 'text-night')
  return (
    <div className="flex flex-col gap-2">
      <ButtonLink href="/consult/new" variant={onNight ? 'light' : 'outline'}>{t('write')}</ButtonLink>
      <div className="flex flex-wrap justify-center gap-x-6">
        <Link href="/consult/org?subject=COMPANY" className={link(t('asCompany'))}>{t('asCompany')}</Link>
        <Link href="/consult/org?subject=COMMUNITY" className={link(t('asCommunity'))}>{t('asCommunity')}</Link>
      </div>
    </div>
  )
}

function Home({ name, regionCode, supporters, news }: { name: string; regionCode: string | null; supporters: EmptyStateSupporter[]; news: EmptyStateNews[] }) {
  const t = useTranslations('app.home')
  const tOffers = useTranslations('consult.offers')
  const tRow = useTranslations('app.talkRow')
  const titleOf = useMyCaseTitle()
  const [items, setItems] = useState<MyCaseItem[] | null>(null)
  useEffect(() => {
    apiFetch<{ cases: MyCaseItem[] }>('/api/cases').then((d) => setItems(d.cases)).catch(() => setItems([]))
  }, [])
  // いちばん上の中身 (あなたの番か、相談を書く入口か) が読み込みのあとに入れ替わらないよう、読めるまで待つ
  if (!items) return <Spinner />
  const readable = items.filter((c) => c.locked === null)
  const turns: TurnItem[] = [
    ...readable.filter((c) => consulteeTurn(c) === 'OFFERS').map((c) => ({ key: c.id, href: `/cases/${c.id}`, headline: titleOf(c), details: c.subjectName, action: t('seeOffers', { count: c.pendingOffers }) })),
    ...readable.filter((c) => consulteeTurn(c) === 'RESOLVE').map((c) => ({ key: c.id, href: `/cases/${c.id}`, headline: titleOf(c), details: t('resolveAsked'), action: t('answerResolve') })),
    ...readable.filter((c) => consulteeTurn(c) === 'REPLY').map((c) => {
      const sender = c.lastMessage?.senderName
      const who = sender && c.lastMessage?.individual ? tOffers('individualShort', { name: sender }) : sender
      return {
        key: c.id, href: `/cases/${c.id}`, headline: titleOf(c),
        details: <><span>{who ?? tRow('formerUser')}: {c.lastMessage?.preview}</span>{c.pendingOffers > 0 && <span>{t('newOffers', { count: c.pendingOffers })}</span>}</>,
        action: who ? t('replyTo', { name: who }) : t('reply'),
      }
    }),
  ]
  const hello = t('hello', { name })
  return (
    <>
      {turns.length > 0 ? (
        <>
          <TurnFrame title={t('yourTurn', { count: turns.length })} items={turns} />
          <WriteLinks />
        </>
      ) : (
        <NightBand className="gap-6">
          <Heading>{hello}</Heading>
          <WriteLinks onNight />
        </NightBand>
      )}
      <MyCases items={readable.filter((c) => consulteeTurn(c) === null)} />
      <LockedCases items={items} />
      {items.length === 0 && (
        <>
          <HowItGoes />
          <SupporterTiles supporters={supporters} regionCode={regionCode} />
          <NewsPreview news={news} />
        </>
      )}
    </>
  )
}

export function HomeView({ supporters, news }: { supporters: EmptyStateSupporter[]; news: EmptyStateNews[] }) {
  return (
    <RequireMe>
      {(me) => (
        <AppFrame>
          <Home name={me.person.displayName} regionCode={me.person.regionCode ?? null} supporters={supporters} news={news} />
        </AppFrame>
      )}
    </RequireMe>
  )
}
