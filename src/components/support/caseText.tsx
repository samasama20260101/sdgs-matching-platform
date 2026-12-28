'use client'

// 支える側の一覧と相談の詳細で使う、社会課題・地域・待っている時間の出し方(画面の見直し 所見 3)
import { useLocale, useTranslations } from 'next-intl'
import { cx } from '@/components/app/ui'
import { caseTitle } from '@/lib/domain/intake'
import { useIndicatorLabel } from '@/lib/client/indicatorLabel'
import type { WaitingLabel } from '@/lib/domain/schedule'
import type { AreaSubject } from '@/lib/domain/supportAreas'
import type { SupportCaseItem } from '@/lib/server/supportCases'

// 地域は名前で出す。英語・スペイン語は英語の名前があればそれを使う。名前がないときだけ記号のまま
export function regionText(item: Pick<SupportCaseItem, 'regionCode' | 'regionName'>, locale: string): string {
  if (!item.regionName) return item.regionCode ?? ''
  return locale === 'ja' ? item.regionName.local : item.regionName.en ?? item.regionName.local
}

// 大項目。ゴールの番号と、相談した人の種類ごとの名前(支える側には SDGs を前に出す)
// wrap: 表の見出しのように幅が決まっている所で、長い名前を折り返す
export function Goal({ subject, goal, onNight = false, wrap = false }: { subject: AreaSubject | 'NATION'; goal: number; onNight?: boolean; wrap?: boolean }) {
  const t = useTranslations('sdgs')
  return (
    <span className={cx('inline-flex items-center', wrap ? 'gap-2' : 'gap-1 whitespace-nowrap')}>
      <span aria-hidden className={cx('min-w-4 shrink-0 rounded-[2px] border px-0.5 text-center text-note leading-4 tabular-nums', onNight ? 'border-on-night' : 'border-mist')}>{goal}</span>
      {t(`area.${subject}.${goal}`)}
    </span>
  )
}

// 相談の大項目を並べる。種類が分からない相談(中身を見せられない相談)では出さない
export function CaseGoals({ item, onNight }: { item: Pick<SupportCaseItem, 'subjectType' | 'areaGoals'>; onNight?: boolean }) {
  const subject = item.subjectType
  return subject && item.areaGoals.map((g) => <Goal key={g} subject={subject} goal={g} onNight={onNight} />)
}

export function useWaitingText(): (wait: WaitingLabel) => string {
  const t = useTranslations('support.card')
  return (wait) => (wait.unit === 'hours' ? t('waitingHours', { value: wait.value }) : t('waitingDays', { value: wait.value }))
}

// 届いてからの日数(1 日に満たなければ時間)を大きな数字で出す。読み上げには「届いてから 3日」と伝える
export function WaitingNumber({ wait, className }: { wait: WaitingLabel; className?: string }) {
  const t = useTranslations('support.card')
  const text = useWaitingText()
  return (
    <span className={cx('shrink-0 whitespace-nowrap', className)}>
      <span className="sr-only">{text(wait)}</span>
      <span aria-hidden className="text-title font-light leading-none tabular-nums">{wait.value}<span className="ml-0.5 text-note font-normal text-mist">{t(wait.unit === 'hours' ? 'unitHours' : 'unitDays', { value: wait.value })}</span></span>
    </span>
  )
}

// 支える側に出す相談の題。日本語以外の画面では、相談した人が選んだ1つ目の選択肢の訳にする(相談した側と同じ決まり)。
// 相談者が退会した相談は API が題を返さないので、退会したことを題の代わりに出す
export function useSupportCaseTitle(): (item: Pick<SupportCaseItem, 'title' | 'subjectType' | 'firstIndicator' | 'consulteeWithdrawn'>) => string {
  const locale = useLocale()
  const label = useIndicatorLabel()
  const t = useTranslations('support.card')
  return (c) => c.consulteeWithdrawn ? t('consulteeWithdrawn') : caseTitle({ locale, savedTitle: c.title ?? '', firstIndicatorLabel: c.subjectType && c.firstIndicator ? label(c.subjectType, c.firstIndicator) : null, ownWords: null })
}
