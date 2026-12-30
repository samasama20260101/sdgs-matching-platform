'use client'

// わたしの相談の一覧(相談ごとの「いま」)。読み込みはホームが行い、ここは並べるだけ
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { Chip, Facts, Frame, RowArrow } from '@/components/app/ui'
import type { LastMessage } from '@/lib/domain/talk'
import { caseTitle } from '@/lib/domain/intake'
import { useIndicatorLabel } from '@/lib/client/indicatorLabel'

export type MyCaseItem = {
  id: string
  // まだ読めない代理の相談(#229)。題・本人の言葉・申し出・やりとりは入らない。一覧には出さず、LockedCases で案内する
  locked: 'MFA' | 'CONSENT' | null
  // 保存してある題(日本語)。画面には言語に合わせた題を出す(caseTitle)。locked のときは null
  title: string | null
  firstIndicator: string | null
  // 本人の言葉の書き出し(40 字まで)
  ownWords: string | null
  status: 'OPEN' | 'MATCHED' | 'RESOLVED' | 'CLOSED' | 'CANCELLED'
  subjectType: 'PERSON' | 'COMPANY' | 'COMMUNITY' | 'NATION'
  subjectName: string | null
  pendingOffers: number
  isProxy: boolean
  // 最後のメッセージ(やりとりの一覧とホームの「あなたの番」)
  lastMessage: LastMessage | null
  // 支え手から解決の報告が届いていて、この人が確かめられる
  resolveAsked: boolean
  createdAt: string
}

// 一覧(ホーム・あなたの番・やりとり)に出す題を、画面の言語で返す
export function useMyCaseTitle(): (item: MyCaseItem) => string {
  const locale = useLocale()
  const label = useIndicatorLabel()
  return (c) => caseTitle({ locale, savedTitle: c.title ?? '', firstIndicatorLabel: c.firstIndicator ? label(c.subjectType, c.firstIndicator) : null, ownWords: c.ownWords })
}

// items には「あなたの番」に出した相談と、まだ読めない代理の相談(locked)を入れない(同じ相談を 1 つの画面に 2 回出さない。#219)
export function MyCases({ items }: { items: MyCaseItem[] }) {
  const t = useTranslations('app.home')
  const titleOf = useMyCaseTitle()
  if (items.length === 0) return null
  return (
    <Frame title={t('myCases')} list>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
        {items.map((c) => (
          <li key={c.id}>
            <Link href={`/cases/${c.id}`} className="flex items-center justify-between gap-4 py-4 text-ink no-underline hover:bg-kinari">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-body font-bold leading-[1.6]">{titleOf(c)}</span>
                <Facts>
                  <Chip color={c.status === 'RESOLVED' ? 'leaf' : 'steel'}>{t(`status.${c.status}`)}</Chip>
                  {c.pendingOffers > 0 && <Chip color="night">{t('newOffers', { count: c.pendingOffers })}</Chip>}
                  {c.isProxy && <Chip>{t('proxy')}</Chip>}
                  {c.subjectName && <Chip>{c.subjectName}</Chip>}
                </Facts>
              </span>
              <RowArrow />
            </Link>
          </li>
        ))}
      </ul>
    </Frame>
  )
}
