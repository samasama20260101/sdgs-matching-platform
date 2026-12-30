'use client'

// 支える側の相談の一覧(#219)。1 件を 1 行にし、線で区切って並べる(Rows の中に置く)。
// 大項目(ゴールの番号と種類ごとの名前)・印・地域・待っている日数。指標の中身は詳細で出す
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { Chip, cx, Facts, Heading, NightBand } from '@/components/app/ui'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { waitingLabel } from '@/lib/domain/schedule'
import { CaseGoals, regionText, useSupportCaseTitle, useWaitingText, WaitingNumber } from './caseText'
import { ButtonLink } from '@/components/app/ButtonLink'

export function supportCaseHref(item: Pick<SupportCaseItem, 'id'>, face: string): string {
  return `/support/cases/${item.id}?face=${encodeURIComponent(face)}`
}

// 相談をさがすの並びの理由(#211)。社会課題と地域が合う相談が上に出る
export function useMatchText(): (match: SupportCaseItem['match']) => string | null {
  const t = useTranslations('support.card')
  return (m) => (!m || (!m.area && !m.region) ? null : m.area && m.region ? t('matchBoth') : m.area ? t('matchArea') : t('matchRegion'))
}

// 印と大項目。急ぐもの・配慮が要るものを先に出す
export function CaseFacts({ item }: { item: SupportCaseItem }) {
  const t = useTranslations('support.card')
  return (
    <>
      {item.urgent && <Chip color="coral">{t('urgent')}</Chip>}
      {item.isMinor && <Chip color="lamp">{t('minor')}</Chip>}
      {item.isSensitive && <Chip color="coral">{t('sensitive')}</Chip>}
      {item.subjectType && item.subjectType !== 'PERSON' && <Chip color="lamp">{item.subjectType === 'COMPANY' ? t('company') : t('community')}</Chip>}
      <CaseGoals item={item} />
    </>
  )
}

// columns: パソコンの幅で、地域・日数・申し出の数を列にそろえる(相談をさがす。見出しは CaseColumns)
export function CaseRow({ item, face, columns = false }: { item: SupportCaseItem; face: string; columns?: boolean }) {
  const t = useTranslations('support.card')
  const tFind = useTranslations('support.find')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  const matchText = useMatchText()(item.match)
  const offers = item.myOfferStatus ? t(`mine.${item.invitationDeclined ? 'INVITATION_DECLINED' : item.myOfferStatus}`) : null
  return (
    <li>
      <Link href={supportCaseHref(item, face)} className={cx('flex items-start gap-4 py-4 text-ink no-underline hover:bg-kinari', columns && 'desk:items-center desk:gap-6 desk:py-6')}>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={cx('text-body font-bold leading-[1.6] text-pretty', columns && 'desk:text-lead')}>{titleOf(item)}</span>
          <Facts>
            <CaseFacts item={item} />
            {item.regionCode && <span className={cx(columns && 'desk:hidden')}>{regionText(item, locale)}</span>}
            {item.language !== 'ja' && <span>{t('language', { lang: item.language })}</span>}
            <span className={cx(columns && 'desk:hidden')}>{offers ?? t('offersShort', { count: item.offersCount })}</span>
          </Facts>
          {matchText && <span className="text-note text-leaf-ink">{matchText}</span>}
        </span>
        {columns && <span className="hidden w-24 shrink-0 text-body desk:block">{item.regionCode ? regionText(item, locale) : ''}</span>}
        <WaitingNumber wait={waitingLabel(item.waitingHours)} className={cx('min-w-12 text-right', columns && 'desk:w-24 desk:text-left')} />
        {columns && <span className="hidden w-24 shrink-0 text-body desk:block">{offers ?? tFind('offersCount', { count: item.offersCount })}</span>}
      </Link>
    </li>
  )
}

// CaseRow の columns の見出し(パソコンの幅だけ)
export function CaseColumns() {
  const t = useTranslations('support.find')
  return (
    <>
      <span className="hidden w-24 shrink-0 desk:block">{t('columnRegion')}</span>
      <span className="hidden w-24 shrink-0 desk:block">{t('columnWaiting')}</span>
      <span className="hidden w-24 shrink-0 desk:block">{t('columnOffers')}</span>
    </>
  )
}

// 紺の面に大きく出す 1 件(相談をさがすの先頭と、返す番がないときの支えるホーム)
export function CaseHero({ item, face, wide = false }: { item: SupportCaseItem; face: string; wide?: boolean }) {
  const t = useTranslations('support.card')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  const waiting = useWaitingText()
  const matchText = useMatchText()(item.match)
  const body = (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {matchText && <span className="text-body text-lamp">{matchText}</span>}
        <Heading level={2} className="desk:text-title">{titleOf(item)}</Heading>
        <Facts onNight>
          {item.urgent && <span className="font-bold text-white">{t('urgent')}</span>}
          {item.isMinor && <span className="text-white">{t('minor')}</span>}
          {item.isSensitive && <span className="font-bold text-white">{t('sensitive')}</span>}
          {item.subjectType && item.subjectType !== 'PERSON' && <span>{item.subjectType === 'COMPANY' ? t('company') : t('community')}</span>}
          <CaseGoals item={item} onNight />
          {item.regionCode && <span>{regionText(item, locale)}</span>}
          <span>{waiting(waitingLabel(item.waitingHours))}</span>
          <span>{item.myOfferStatus ? t(`mine.${item.invitationDeclined ? 'INVITATION_DECLINED' : item.myOfferStatus}`) : t('offersShort', { count: item.offersCount })}</span>
        </Facts>
      </div>
      <ButtonLink href={supportCaseHref(item, face)} variant="light" className="shrink-0">{t('read')}</ButtonLink>
    </>
  )
  // wide: 段の右側いっぱいに置くとき(相談をさがすのパソコンの幅)。ふつうは画面の端まで塗り、中身を本文の段にそろえる
  if (wide) return <section className="flex flex-col gap-4 bg-night px-6 py-6 text-white max-[22.5rem]:px-4 desk:flex-row desk:items-end desk:justify-between desk:gap-12 desk:p-8">{body}</section>
  return <NightBand>{body}</NightBand>
}
