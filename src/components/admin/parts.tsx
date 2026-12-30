'use client'

// 運営の画面で使う小さな部品(#219)。1 件を「左に内容・右に操作」で並べる(スマホの幅では縦に積む)
import type { ReactNode } from 'react'
import { cx, ErrorNote, Facts, Heading, SelectField } from '@/components/app/ui'

// 状態での切り替え。件数があれば添える。4 つ以上は、スマホの幅で折り返さないように選ぶ欄にする
export function AdminTabs<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { key: T; text: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  const many = options.length > 3
  return (
    <>
      {many && (
        <SelectField label={label} hideLabel value={value} onChange={(e) => onChange(e.target.value as T)} className="desk:hidden">
          {options.map((o) => <option key={o.key} value={o.key}>{o.text}{o.count === undefined ? '' : ` ${o.count}`}</option>)}
        </SelectField>
      )}
      <div role="tablist" aria-label={label} className={cx('gap-6 border-b border-line', many ? 'hidden desk:flex' : 'flex')}>
        {options.map((o) => (
          <button key={o.key} type="button" role="tab" aria-selected={o.key === value} onClick={() => onChange(o.key)} className={cx('flex min-h-[48px] items-center gap-2 whitespace-nowrap text-body', o.key === value ? 'font-bold text-ink shadow-[inset_0_-2px_0_var(--color-night)]' : 'text-mist hover:text-ink')}>
            {o.text}{o.count !== undefined && <span className="font-normal">{o.count}</span>}
          </button>
        ))}
      </div>
    </>
  )
}

// 項目と値の表。値が空の行は出さない
export function Details({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false)
  if (shown.length === 0) return null
  return (
    <dl className="m-0 grid grid-cols-[minmax(5em,auto)_minmax(0,1fr)] gap-x-6 gap-y-2 text-body">
      {shown.map(([k, v], i) => (
        <div key={`${k}${i}`} className="contents">
          <dt className="max-w-[12em] text-mist">{k}</dt>
          <dd className="m-0 whitespace-pre-wrap break-words">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function AdminList({ children }: { children: ReactNode }) {
  return <div className="flex flex-col -mt-6 divide-y divide-line-strong border-b border-line-strong">{children}</div>
}

// 1 件。facts: 題の下の短い事実 / side: 操作(パソコンの幅では右の段) / focused: 知らせのリンクから開いた件
export function AdminItem({ id, title, facts, side, focused = false, error, children }: { id?: string; title: ReactNode; facts?: ReactNode; side?: ReactNode; focused?: boolean; error?: ReactNode; children?: ReactNode }) {
  return (
    <article id={id} className={cx('scroll-mt-4 py-6', focused && '-mx-4 bg-kinari px-4 shadow-[inset_3px_0_0_var(--color-night)]')}>
      <div className={cx('grid gap-6', Boolean(side) && 'desk:grid-cols-[minmax(0,1fr)_320px] desk:gap-10')}>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Heading level={2} sentence>{title}</Heading>
            {facts && <Facts>{facts}</Facts>}
          </div>
          {children}
        </div>
        {side && <div className="flex min-w-0 flex-col gap-4">{side}<ErrorNote>{error}</ErrorNote></div>}
      </div>
    </article>
  )
}

// 操作の途中で開く入力のまとまり、確かめる材料など、一段下げて見せる所
export function Inset({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
      {title && <Heading level={3}>{title}</Heading>}
      {children}
    </div>
  )
}
