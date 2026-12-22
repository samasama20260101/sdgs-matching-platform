'use client'

// 相談する｜ホーム(盤 13 の前、#219): 一番上の紺の面に「あなたの番」(届いた申し出・返事)、その下に相談を書く入口と、ほかの相談の「いま」
// (画面の見直し 所見 7)。返す番がないときは、紺の面に相談を書く入口を出す。
// 相談がまだない人には、相談の進み方・相談を受けている支援団体・お知らせを出す(#177)
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { MyCases, useMyCaseTitle, type MyCaseItem } from '@/components/consult/MyCases'
import { buttonClass, cx, Heading, NightBand, Spinner } from '@/components/app/ui'
import { TurnBand, type TurnItem } from '@/components/app/TurnBand'
import { talkTurn } from '@/lib/domain/talk'
import { HowItGoes, NewsPreview, SupporterTiles, type EmptyStateNews, type EmptyStateSupporter } from '@/components/consult/EmptyStates'

const offersWaiting = (c: MyCaseItem) => c.status === 'OPEN' && c.pendingOffers > 0
const replyWaiting = (c: MyCaseItem) => c.status === 'MATCHED' && talkTurn(c.lastMessage, 'CONSULTEE') === 'mine'

function WriteLinks({ onNight = false }: { onNight?: boolean }) {
  const t = useTranslations('app.home')
  const link = cx('inline-flex min-h-[44px] items-center text-t14 underline underline-offset-4', onNight ? 'text-white' : 'text-night')
  return (
    <div className="flex flex-col gap-2">
      <Link href="/consult/new" className={buttonClass(onNight ? 'light' : 'outline', 'text-t16')}>{t('write')}</Link>
      <div className="flex flex-wrap justify-center gap-x-6">
        <Link href="/consult/org?subject=COMPANY" className={link}>{t('asCompany')}</Link>
        <Link href="/consult/org?subject=COMMUNITY" className={link}>{t('asCommunity')}</Link>
      </div>
    </div>
  )
}

function Home({ name, regionCode, supporters, news }: { name: string; regionCode: string | null; supporters: EmptyStateSupporter[]; news: EmptyStateNews[] }) {
  const t = useTranslations('app.home')
  const titleOf = useMyCaseTitle()
  const [items, setItems] = useState<MyCaseItem[] | null>(null)
  useEffect(() => {
    apiFetch<{ cases: MyCaseItem[] }>('/api/cases').then((d) => setItems(d.cases)).catch(() => setItems([]))
  }, [])
  // 紺の面の中身 (あなたの番か、相談を書く入口か) が読み込みのあとに入れ替わらないよう、読めるまで待つ
  if (!items) return <Spinner />
  const turns: TurnItem[] = [
    ...items.filter(offersWaiting).map((c) => ({ key: c.id, href: `/cases/${c.id}`, headline: titleOf(c), details: c.subjectName, action: t('seeOffers', { count: c.pendingOffers }) })),
    ...items.filter(replyWaiting).map((c) => {
      const who = c.lastMessage?.senderName
      return {
        key: c.id, href: `/cases/${c.id}`, headline: titleOf(c),
        details: <><span>{who ? `${who}: ` : ''}{c.lastMessage?.preview}</span>{c.pendingOffers > 0 && <span>{t('newOffers', { count: c.pendingOffers })}</span>}</>,
        action: who ? t('replyTo', { name: who }) : t('reply'),
      }
    }),
  ]
  const hello = t('hello', { name })
  return (
    <>
      {turns.length > 0 ? (
        <>
          <TurnBand label={t('yourTurn', { count: turns.length })} who={hello} items={turns} />
          <WriteLinks />
        </>
      ) : (
        <NightBand className="gap-6">
          <Heading>{hello}</Heading>
          <WriteLinks onNight />
        </NightBand>
      )}
      <MyCases items={items.filter((c) => !offersWaiting(c) && !replyWaiting(c))} />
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
