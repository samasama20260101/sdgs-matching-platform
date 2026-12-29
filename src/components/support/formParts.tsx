'use client'

// 支える側の入力と設定の画面で使う形(#219)。まとまりは枠で囲まず、名前・線・余白で分ける
import type { ReactNode } from 'react'
import { Link } from '@/i18n/navigation'
import { LineIcon } from '@/components/app/LineIcon'
import { cx, RowArrow, SectionLabel, Tip } from '@/components/app/ui'

// 入力や設定のまとまり。上の線で前のまとまりと分ける(前のまとまりが Rows で終わるときは線が二重になるので line={false} にする)。
// 名前のない入力の並びには label を渡さない
export function FormSection({ label, tip, line = true, className, children }: { label?: ReactNode; tip?: { label: string; text: ReactNode; kind?: 'info' | 'warn' }; line?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={cx('flex flex-col gap-4', line && 'border-t border-line pt-6', className)}>
      {label && (
        <div className="flex items-center gap-2">
          <SectionLabel>{label}</SectionLabel>
          {tip && <Tip kind={tip.kind} label={tip.label}>{tip.text}</Tip>}
        </div>
      )}
      {children}
    </section>
  )
}

// 手順や問いの番号。順番は <ol> が読み上げるので、数字は飾り
export function StepNumber({ n }: { n: number }) {
  return <span aria-hidden className="w-6 shrink-0 text-title font-light leading-none tabular-nums text-night">{n}</span>
}

// 行の全体が押せる、ほかの画面への入口(Rows の中に置く)
export function LinkRow({ href, note, children }: { href: string; note?: ReactNode; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-[56px] items-center justify-between gap-4 py-2 text-body leading-[1.6] text-ink no-underline hover:bg-kinari">
        <span className="flex min-w-0 flex-col gap-1">
          <span>{children}</span>
          {note && <span className="text-note text-mist">{note}</span>}
        </span>
        <RowArrow />
      </Link>
    </li>
  )
}

// 押すと、その場で下に開く行(Rows の中)
export function FoldRow({ title, summary, value, children }: { title: ReactNode; summary?: ReactNode; value?: ReactNode; children: ReactNode }) {
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-4 py-2 text-body leading-[1.6] [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-1 flex-col">
            <span>{title}</span>
            {summary && <span className="text-note text-mist">{summary}</span>}
          </span>
          {value}
          <LineIcon name="down" size={20} className="shrink-0 group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-4 pb-4">{children}</div>
      </details>
    </li>
  )
}

// 前の画面へ戻るリンク
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 justify-self-start text-body text-mist no-underline hover:text-ink"><LineIcon name="back" size={20} />{children}</Link>
}

// 1 つを選ぶ丸いボタンの並び。bold: 入力の欄として使うとき(名前をほかの欄とそろえる) / errorId: 誤りがあるときの、誤りの文(FieldError)の id
export function Choices<T extends string>({ name, legend, options, value, onChange, bold = false, errorId }: { name: string; legend: string; options: readonly { key: T; text: string }[]; value: T | null; onChange: (v: T) => void; bold?: boolean; errorId?: string }) {
  return (
    <fieldset role="radiogroup" aria-invalid={errorId ? true : undefined} aria-describedby={errorId} className="m-0 flex min-w-0 flex-col border-0 p-0">
      <legend className={bold ? 'p-0 text-body font-bold' : 'p-0 pb-1 text-note text-mist'}>{legend}</legend>
      {options.map((o) => (
        <label key={o.key} className={cx('flex min-h-[44px] items-center gap-2 text-body desk:min-h-[40px]', o.key === value && 'font-bold')}>
          <input type="radio" name={name} checked={o.key === value} onChange={() => onChange(o.key)} className="m-0 h-4 w-4 shrink-0 accent-night" />
          {o.text}
        </label>
      ))}
    </fieldset>
  )
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-[44px] items-center gap-2 text-body">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="m-0 h-4 w-4 shrink-0 accent-night" />
      {children}
    </label>
  )
}
