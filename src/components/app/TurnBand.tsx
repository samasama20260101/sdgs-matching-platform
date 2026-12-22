'use client'

// ホームのいちばん上の紺の面「あなたの番」(#219)。相談する側・支える側で同じ形にする。
// 先頭の 1 件を大きく出し、2 件目からは線で区切って小さく続ける。押すと何が起きるかをボタンに書く
import type { ReactNode } from 'react'
import { Link } from '@/i18n/navigation'
import { TomoshibiDot } from './LineIcon'
import { buttonClass, cx, NightBand } from './ui'

export type TurnItem = { key: string; href: string; headline: string; details: ReactNode; action: string }

// 相手の言葉のように短い見出しは大きく出す。長い題を同じ大きさで出すと、スマホで 4 行を超える
const SHORT_HEADLINE = 24

export function TurnBand({ label, who, items }: { label: string; who: string; items: readonly TurnItem[] }) {
  return (
    <NightBand label={label} className="gap-6">
      <h1 className="m-0 flex items-center gap-2 text-t14 font-normal text-on-night">
        <TomoshibiDot />
        {label}
        <span className="ml-auto truncate">{who}</span>
      </h1>
      {items.map((item, i) => (
        <div key={item.key} className={cx('flex flex-col gap-4', i > 0 && 'border-t border-night-line pt-6')}>
          <div className="flex flex-col gap-2">
            <h2 className={cx('m-0 font-bold text-pretty', i > 0 ? 'text-t16 leading-[1.6]' : item.headline.length <= SHORT_HEADLINE ? 'text-t28 leading-[1.5]' : 'text-t20 leading-[1.6]')}>{item.headline}</h2>
            {item.details && <div className="flex flex-col text-t14 leading-[1.7] text-on-night">{item.details}</div>}
          </div>
          <Link href={item.href} className={buttonClass(i > 0 ? 'lightOutline' : 'light', 'desk:self-start')}>{item.action}</Link>
        </div>
      ))}
    </NightBand>
  )
}
