'use client'

// ボタンの見た目のリンク。文字数に合わせて字間を広げる(labelSpacing)。
// buttonClass は 'use client' の ui.tsx にあり、サーバーの画面から呼ぶと実行時に 500 になる。ブラウザ側の画面でも、字間が付くのでこちらを使う
import type { AnchorHTMLAttributes, ComponentProps } from 'react'
import { Link } from '@/i18n/navigation'
import { buttonClass, cx, spacingOf } from './ui'

type Variant = Parameters<typeof buttonClass>[0]

export function ButtonLink({ variant, className, children, ...rest }: Omit<ComponentProps<typeof Link>, 'className'> & { variant?: Variant; className?: string }) {
  return <Link {...rest} className={buttonClass(variant, cx(spacingOf(children), className))}>{children}</Link>
}

// 外のサイトなど、画面の言語を付けない素の <a>
export function ButtonAnchor({ variant, className, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return <a {...rest} className={buttonClass(variant, cx(spacingOf(children), className))}>{children}</a>
}
