'use client'

// 「LINEでログイン」のボタン(#181)。色は LINE のログインボタンのガイドラインの緑と白文字
// (https://developers.line.biz/ja/docs/line-login/login-button/)。上に乗せたとき黒 10%・押したとき黒 30% を重ねた色(brightness で同じ色になる)。
// ガイドラインでは LINE のアイコンと縦線も要る。アイコンは公式のテンプレートから入れる(本番に出す前に)
import type { ButtonHTMLAttributes } from 'react'
import { cx } from '@/components/app/ui'

export function LineLoginButton({ className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('inline-flex min-h-[48px] items-center justify-center gap-2 rounded-[16px] bg-line-green px-4 text-t15 font-bold text-white transition hover:brightness-90 active:brightness-70 disabled:cursor-not-allowed disabled:opacity-60', className)}
    >
      {children}
    </button>
  )
}
