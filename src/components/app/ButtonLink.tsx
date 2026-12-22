'use client'

// ボタンの見た目のリンク。サーバーで描く画面(お知らせ・支援団体・ストーリー)で使う。
// buttonClass は 'use client' の ui.tsx にあり、サーバーの画面から呼ぶと実行時に 500 になる。ブラウザ側の画面では buttonClass をそのまま使ってよい
import type { AnchorHTMLAttributes, ComponentProps } from 'react'
import { Link } from '@/i18n/navigation'
import { buttonClass } from './ui'

type Variant = Parameters<typeof buttonClass>[0]

export function ButtonLink({ variant, className, ...rest }: Omit<ComponentProps<typeof Link>, 'className'> & { variant?: Variant; className?: string }) {
  return <Link {...rest} className={buttonClass(variant, className)} />
}

// 外のサイトなど、画面の言語を付けない素の <a>
export function ButtonAnchor({ variant, className, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return <a {...rest} className={buttonClass(variant, className)}>{children}</a>
}
