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

// 前の画面へ戻るリンク
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 justify-self-start text-body text-mist no-underline hover:text-ink"><LineIcon name="back" size={20} />{children}</Link>
}
