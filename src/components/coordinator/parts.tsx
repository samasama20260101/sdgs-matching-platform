'use client'

// コーディネーターの画面で使う小さな部品(#212)
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Facts, Heading } from '@/components/app/ui'
import { Goal } from '@/components/support/caseText'
import { AREA_GOALS, parseAreaKey } from '@/lib/domain/supportAreas'
import type { StatsColumnLabel } from '@/lib/server/coordinatorStats'

// 日付は日本時間の暦の日で出す。YYYY-MM-DD はその日のまま、時刻つきは日本時間の日にする
export function dayText(value: string, locale: string): string {
  const day = value.length === 10
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: day ? 'UTC' : 'Asia/Tokyo' }).format(new Date(day ? `${value}T00:00:00Z` : value))
}

// 集計とレポートの地域の名前。t は support.coordinator の訳
export function columnLabel(c: StatsColumnLabel, t: (key: string) => string, locale: string): string {
  if (c.kind === 'nation') return t('data.nation')
  if (c.kind === 'block') return t(`data.block.${c.key}`)
  return c.name ? (locale === 'ja' ? c.name.local : c.name.en ?? c.name.local) : c.key
}

// 担当の社会課題。大項目の名前は相談者の種類で違うので、種類をまたぐときは種類も書く
export function IssueAreaChips({ keys }: { keys: readonly string[] }) {
  const t = useTranslations('support.coordinator')
  const areas = keys.flatMap((k) => { const a = parseAreaKey(k); return a && AREA_GOALS[a.subject].includes(a.goal) ? [a] : [] })
  const subjects = [...new Set(areas.map((a) => a.subject))]
  if (areas.length === 0) return <span className="text-body">{t('settings.allIssues')}</span>
  return (
    <span className="flex flex-col gap-1">
      {subjects.map((s) => (
        <Facts key={s} className="text-ink">
          <span className="text-mist">{t(`data.subject.${s}`)}</span>
          {areas.filter((a) => a.subject === s).map((a) => <Goal key={a.goal} subject={s} goal={a.goal} />)}
        </Facts>
      ))}
    </span>
  )
}

// 小窓。閉じる・Esc・外を押すと onClose。フォーカスの閉じ込めは <dialog> に任せる
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}
      className="m-auto w-[calc(100vw-32px)] max-w-[480px] rounded-tool border-0 bg-paper p-0 text-ink backdrop:bg-ink/50"
    >
      <div className="flex flex-col gap-6 p-6">
        <div id={id}><Heading level={2}>{title}</Heading></div>
        {children}
      </div>
    </dialog>
  )
}
