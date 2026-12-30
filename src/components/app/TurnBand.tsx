'use client'

// ホームのいちばん上の「あなたの番」(#219)。押すと何が起きるかをボタンに書く。
// 支える側(TurnBand)は紺の面で、先頭の 1 件を大きく出す。相談する側(TurnFrame)は黄色の枠で、どの相談も同じ大きさで出す
// (2026-12-23 代表「文字の大きさに違いはできるだけ出さない」「枠や色で境界を明示する」)
import type { ReactNode } from 'react'
import { TomoshibiDot } from './LineIcon'
import { ButtonLink } from './ButtonLink'
import { cx, Frame, NightBand } from './ui'

// notice: 題の上の黄色の札(返事の目安を過ぎた、#241)。支える側だけ
export type TurnItem = { key: string; href: string; headline: string; details: ReactNode; action: string; notice?: string }

export function TurnBand({ label, who, items }: { label: string; who: string; items: readonly TurnItem[] }) {
  return (
    <NightBand label={label} className="gap-6">
      <h1 className="m-0 flex items-center gap-2 text-body font-normal text-on-night">
        <TomoshibiDot />
        {label}
        <span className="ml-auto truncate">{who}</span>
      </h1>
      {items.map((item, i) => (
        <div key={item.key} className={cx('flex flex-col gap-4', i > 0 && 'border-t border-night-line pt-6')}>
          <div className="flex flex-col gap-2">
            {item.notice && <span className="self-start rounded-md bg-tomoshibi px-2 py-1 text-note font-bold text-ink">{item.notice}</span>}
            <h2 className={cx('m-0 font-bold text-pretty', 'leading-[1.6]', i > 0 ? 'text-lead' : 'text-head')}>{item.headline}</h2>
            {item.details && <div className="flex flex-col text-body leading-[1.7] text-on-night">{item.details}</div>}
          </div>
          <ButtonLink href={item.href} variant={i > 0 ? 'lightOutline' : 'light'} className="desk:self-start">{item.action}</ButtonLink>
        </div>
      ))}
    </NightBand>
  )
}

export function TurnFrame({ title, items }: { title: string; items: readonly TurnItem[] }) {
  return (
    <Frame kind="turn" level={1} title={title} list>
      {items.map((item) => (
        <div key={item.key} className="flex flex-col gap-4 py-6">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-lead font-bold leading-[1.6] text-pretty">{item.headline}</h2>
            {item.details && <div className="flex flex-col text-body leading-[1.7] text-ink-soft">{item.details}</div>}
          </div>
          <ButtonLink href={item.href} className="desk:self-start">{item.action}</ButtonLink>
        </div>
      ))}
    </Frame>
  )
}
