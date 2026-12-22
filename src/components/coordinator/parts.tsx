'use client'

// コーディネーターの画面で使う小さな部品(#212)
import { useEffect, useId, useRef, type ReactNode, type SelectHTMLAttributes } from 'react'
import { useTranslations } from 'next-intl'
import { cx } from '@/components/app/ui'
import { AREA_GOALS, parseAreaKey, type AreaSubject } from '@/lib/domain/supportAreas'

// 日付は日本時間の暦の日で出す。YYYY-MM-DD はその日のまま、時刻つきは日本時間の日にする
export function dayText(value: string, locale: string): string {
  const day = value.length === 10
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: day ? 'UTC' : 'Asia/Tokyo' }).format(new Date(day ? `${value}T00:00:00Z` : value))
}

export function SelectField({ label, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-t13 font-bold">{label}</span>
      <select {...rest} className="min-h-[48px] w-full rounded-tool border-[1.5px] border-line-strong bg-paper px-3 text-t16 text-ink">{children}</select>
    </label>
  )
}

// 2〜3 個から 1 つを選ぶ切り替え(期間・だれの相談か・件数か割合か)
export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { key: T; text: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex gap-0.5 rounded-tool bg-steel p-[3px]">
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.key === value} onClick={() => onChange(o.key)}
          className={cx('min-h-[44px] rounded-tool px-3.5 text-t13_5 font-bold text-ink', o.key === value && 'bg-paper shadow-sm')}>
          {o.text}
        </button>
      ))}
    </div>
  )
}

export function GoalChip({ subject, goal }: { subject: AreaSubject | 'NATION'; goal: number }) {
  const tSdgs = useTranslations('sdgs')
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-night px-2 py-0.5 text-t11_5 font-bold text-white">
      <span aria-hidden className="opacity-80">{goal}</span>{tSdgs(`area.${subject}.${goal}`)}
    </span>
  )
}

// 担当の社会課題。大項目の名前は相談者の種類で違うので、種類をまたぐときは種類も書く
export function IssueAreaChips({ keys }: { keys: readonly string[] }) {
  const t = useTranslations('support.coordinator')
  const areas = keys.flatMap((k) => { const a = parseAreaKey(k); return a && AREA_GOALS[a.subject].includes(a.goal) ? [a] : [] })
  const subjects = [...new Set(areas.map((a) => a.subject))]
  if (areas.length === 0) return <span className="text-t13 text-ink-soft">{t('settings.allIssues')}</span>
  return (
    <>
      {subjects.map((s) => (
        <span key={s} className="flex flex-wrap items-center gap-1">
          <span className="text-t12 text-mist">{t(`data.subject.${s}`)}</span>
          {areas.filter((a) => a.subject === s).map((a) => <GoalChip key={a.goal} subject={s} goal={a.goal} />)}
        </span>
      ))}
    </>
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
      className="m-auto w-[calc(100vw-32px)] max-w-[480px] rounded-soft border-0 bg-paper p-0 text-ink backdrop:bg-ink/50"
    >
      <div className="flex flex-col gap-4 p-5">
        <h2 id={id} className="m-0 text-t16 font-bold leading-[1.6]">{title}</h2>
        {children}
      </div>
    </dialog>
  )
}
