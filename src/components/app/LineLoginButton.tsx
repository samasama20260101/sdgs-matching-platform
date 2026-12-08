'use client'

// 「LINEでログイン」のボタン(#181)。LINE ログインボタンのデザインガイドラインと利用ガイドラインに合わせる
// (https://developers.line.biz/ja/docs/line-login/login-button/ ・ https://terms2.line.me/LINE_Developers_Guidelines_for_Login_Button)。
// - アイコンは公式のテンプレートの画像をそのまま使う(public/brand/line/line-icon-88.png = DeskTop/2x/44dp/line_88.png)。
//   縦横比・色を変えない。画像を変えるよう LINE から言われたら差し替える
// - 地は #06C755、文字とアイコンは白。上に乗せたとき黒 10%・押したとき黒 30% を地の上に重ね、アイコンと文字はその上に置く
// - アイコンと文字のあいだに黒 8% の縦線。文字は 1 行で、左右の余白は吹き出しの幅以上
// - まわりに吹き出しの左の余白以上の空き(保護エリア)を取る。並べる側で gap を 12px 以上にする
// - 無効の色(白地)は使わない。押せないあいだは aria-disabled にして押しても何もしない
import type { ButtonHTMLAttributes, MouseEvent } from 'react'
import { cx } from '@/components/app/ui'

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> & { size?: 'md' | 'sm'; busy?: boolean }

export function LineLoginButton({ className, children, size = 'md', busy = false, onClick, ...rest }: Props) {
  const height = size === 'sm' ? 'h-10 text-t13' : 'h-12 text-t15'
  const textPad = size === 'sm' ? 'px-8' : 'px-10'
  return (
    <button
      type="button"
      {...rest}
      aria-disabled={busy || undefined}
      onClick={(e: MouseEvent<HTMLButtonElement>) => { if (!busy) onClick?.(e) }}
      className={cx('group relative inline-flex items-stretch overflow-hidden rounded-[16px] bg-line-green font-bold text-white', busy ? 'cursor-wait' : 'cursor-pointer', height, className)}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0 bg-black opacity-0 transition-opacity group-hover:opacity-10 group-active:opacity-30" />
      {/* eslint-disable-next-line @next/next/no-img-element -- 公式の画像をそのまま出す(next/image の最適化で作り直さない) */}
      <img src="/brand/line/line-icon-88.png" alt="" aria-hidden className="relative aspect-square h-full w-auto shrink-0" />
      <span aria-hidden className="relative w-px shrink-0 bg-black/[0.08]" />
      <span className="relative flex flex-1 items-center justify-center whitespace-nowrap">
        <span className={cx('btn-track', textPad)}>{children}</span>
      </span>
    </button>
  )
}
