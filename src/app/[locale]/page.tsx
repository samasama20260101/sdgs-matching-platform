'use client'

// 入口(盤 10、#219)。だれの困りごとかを選んでもらう。ログインしていれば、その人のホームへ。
// パソコンの幅では、左の紺の面に題、右に選ぶ所を置く。スマホでは縦に並べる
import { Suspense, useEffect, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { Link, useRouter } from '@/i18n/navigation'
import { LanguageSwitcher } from '@/components/i18n/LanguageSwitcher'
import { useSession } from '@/components/app/SessionProvider'
import { useWithdrawnNotice } from '@/lib/client/withdrawnNotice'
import { Footer } from '@/components/app/Footer'
import { LineIcon } from '@/components/app/LineIcon'
import { Mark } from '@/components/app/Mark'
import { NamiaGlow } from '@/components/app/NamiaGlow'
import { cx, Notified, SectionLabel } from '@/components/app/ui'

// 夜の海にナミアが立ち、おなかの光から輪が広がる。題の面の飾り(共有画像 public/og-image.png と同じ絵柄)
function NamiaLight({ size, rings, className }: { size: number; rings: number[]; className: string }) {
  const max = rings[rings.length - 1]
  return (
    <div aria-hidden className={cx('pointer-events-none absolute', className)}>
      {/* 輪の中心は、NamiaGlow の光の位置(52%・73%)に合わせる */}
      <svg viewBox={`${-max} ${-max} ${max * 2} ${max * 2}`} width={max * 2} height={max * 2} className="absolute left-[52%] top-[73%] max-w-none -translate-x-1/2 -translate-y-1/2">
        {rings.map((r) => <circle key={r} r={r - 1} fill="none" stroke="var(--color-night-soft)" />)}
      </svg>
      <NamiaGlow size={size} alt="" />
    </div>
  )
}

function Light() {
  return (
    <>
      {/* スマホ: 文の下の右寄り */}
      <NamiaLight size={96} rings={[50, 78, 108]} className="bottom-2 right-7 desk:hidden" />
      <NamiaLight size={220} rings={[120, 176, 240, 316]} className="bottom-10 right-[18%] hidden desk:block" />
    </>
  )
}

function Way({ href, title, note, main = false }: { href: string; title: string; note: string; main?: boolean }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-4 py-4 text-ink no-underline hover:bg-kinari desk:py-6">
        <span className="flex flex-col gap-1">
          <span className={cx('font-bold leading-[1.4]', main ? 'text-head desk:text-title' : 'text-lead desk:text-head')}>{title}</span>
          <span className="text-note text-mist desk:text-body">{note}</span>
        </span>
        <LineIcon name="right" size={24} className="shrink-0" />
      </Link>
    </li>
  )
}

function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="inline-flex min-h-[44px] items-center text-body text-night underline underline-offset-4">{children}</Link>
}

function EntryInner() {
  const t = useTranslations('app.entry')
  const tShell = useTranslations('app.shell')
  const { state, mode } = useSession()
  const router = useRouter()
  const params = useSearchParams()
  // 退会してここへ移ってきた(1 回だけ)
  const withdrawn = useWithdrawnNotice()
  // 本屋などの相談所の QR から来たとき(相談所コード)。コードは相談を書く画面まで持っていき、相談に記録する
  const shop = params.get('shop')

  useEffect(() => {
    if (state.status === 'ready' && !shop) {
      router.replace(state.me.person.role === 'ADMIN' ? '/admin' : mode === 'support' ? '/support' : '/home')
    }
  }, [state, mode, router, shop])

  const withShop = (path: string) => (shop ? `${path}${path.includes('?') ? '&' : '?'}shop=${encodeURIComponent(shop)}` : path)

  // 言語の切り替えとログイン。スマホでは紺の面の上、パソコンでは右の面の上に置く
  const tools = (onNight: boolean) => (
    <div className="flex shrink-0 items-center desk:gap-2">
      <LanguageSwitcher onNight={onNight} />
      {(state.status === 'anonymous' || state.status === 'unavailable') && <Link href="/start" className={cx('inline-flex min-h-[44px] items-center whitespace-nowrap text-body font-bold no-underline', onNight ? 'text-white' : 'text-night')}>{tShell('login')}</Link>}
    </div>
  )
  return (
    <div className="grid min-h-dvh grid-cols-1 bg-paper text-body text-ink desk:grid-cols-[minmax(0,7fr)_minmax(0,6fr)]">
      <header className="relative flex flex-col overflow-hidden bg-night px-6 pb-36 text-white max-[22.5rem]:px-4 desk:px-16 desk:pb-16 desk:pt-8">
        <Light />
        <div className="relative flex h-14 items-center justify-between">
          <span className="flex items-center gap-2"><Mark onNight /><span className="whitespace-nowrap font-logo text-[clamp(0.875rem,4.3vw,1.125rem)] font-[700] desk:text-head">{tShell('brand')}</span></span>
          <div className="desk:hidden">{tools(true)}</div>
        </div>
        <div className="relative flex flex-col gap-4 pt-12 desk:gap-6 desk:pt-32">
          {/* 日本語は語の途中で折り返さず、文言に入れた切れ目(<wbr>)だけで折り返す */}
          <h1 className="m-0 text-title font-bold leading-[1.5] text-balance lang-ja:break-keep desk:text-hero">{t.rich('title', { br: () => <br />, wbr: () => <wbr /> })}</h1>
          <p className="m-0 max-w-[32em] text-body leading-[1.9] text-on-night desk:text-lead">{t('lead')}</p>
        </div>
      </header>
      <main className="flex min-w-0 flex-col px-6 py-6 max-[22.5rem]:px-4 desk:px-16 desk:py-4">
        <div className="hidden justify-end desk:flex">{tools(false)}</div>
        <Notified>
          {withdrawn && <p className="m-0 mb-6 flex items-center gap-2 rounded-tool border-2 border-leaf bg-leaf-soft p-4 text-lead font-bold text-leaf-ink desk:mt-6"><LineIcon name="check" size={20} className="shrink-0" />{t('withdrawn')}</p>}
        </Notified>
        <nav aria-label={t('entriesLabel')} className="flex flex-col gap-4 desk:my-auto desk:py-8">
          {shop && <span className="text-body text-leaf-ink">{t('fromShop')}</span>}
          <SectionLabel>{t('whose')}</SectionLabel>
          <ul className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
            <Way main href={withShop('/consult/new')} title={t('mine')} note={t('mineNote')} />
            <Way href={withShop('/consult/org?subject=COMPANY')} title={t('company')} note={t('companyNote')} />
            <Way href={withShop('/consult/org?subject=COMMUNITY')} title={t('community')} note={t('communityNote')} />
          </ul>
          <TextLink href="/trial">{t('trial')}</TextLink>
        </nav>
        <div className="flex flex-wrap gap-x-6">
          <TextLink href="/support/join">{t('becomeSupporter')}</TextLink>
          <TextLink href="/learn">{t('learn')}</TextLink>
        </div>
        <Footer />
      </main>
    </div>
  )
}

export default function EntryPage() {
  return (
    <Suspense fallback={null}>
      <EntryInner />
    </Suspense>
  )
}
