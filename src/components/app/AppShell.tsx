'use client'

// 画面の枠(盤 04、#219): 上のヘッダー(相談する / 支える の切り替え)と、画面の切り替え。
// 画面の切り替えは、スマホでは下のタブ、パソコンの幅ではヘッダーの中に出す。
// よりそいホットライン・119・110 の「いますぐ話したい」は置かない(2026-11-23 代表の要望で外した。#160)
// 相談する: ホーム・やりとり・知る・マイページ / 支える: ホーム・さがす・やりとり・マイページ(コーディネーターの契約があれば、パソコンのヘッダーにコーディネーターも)
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Link, usePathname, useRouter } from '@/i18n/navigation'
import { LanguageSwitcher } from '@/components/i18n/LanguageSwitcher'
import { useFace } from '@/components/support/useFace'
import { LineIcon } from './LineIcon'
import { Mark } from './Mark'
import { useSession, type Mode } from './SessionProvider'
import { cx, Segmented, spacingOf, type Tone } from './ui'

const CONSULT_TABS = [
  { key: 'home', href: '/home', icon: 'home' },
  { key: 'talk', href: '/talk', icon: 'talk' },
  { key: 'learn', href: '/learn', icon: 'learn' },
  { key: 'me', href: '/me', icon: 'me' },
] as const

const SUPPORT_TABS = [
  { key: 'home', href: '/support', icon: 'home' },
  { key: 'find', href: '/support/find', icon: 'find' },
  { key: 'talk', href: '/support/talk', icon: 'talk' },
  { key: 'me', href: '/me', icon: 'me' },
] as const

// ホームは同じ URL のときだけ、ほかは下の階層を開いているときも「いる場所」にする
function isHere(pathname: string, href: string): boolean {
  return href === '/support' || href === '/home' ? pathname === href : pathname.startsWith(href)
}

function useTabs() {
  const { mode, state } = useSession()
  // 運営は相談する顔と支える顔を持たない
  if (state.status !== 'ready' || state.me.person.role === 'ADMIN') return null
  return mode === 'support' ? SUPPORT_TABS : CONSULT_TABS
}

function ModeSwitch() {
  const t = useTranslations('app.shell')
  const { mode, setMode } = useSession()
  const router = useRouter()
  const pick = (next: Mode) => {
    setMode(next)
    router.push(next === 'support' ? '/support' : '/home')
  }
  return (
    <Segmented role="tablist" label={t('modeLabel')} value={mode} onChange={pick} options={(['consult', 'support'] as const).map((key) => ({ key, text: t(`mode.${key}`) }))} />
  )
}

function HeaderNav() {
  const t = useTranslations('app.tabs')
  const tCoordinator = useTranslations('support.coordinator')
  const tabs = useTabs()
  const { mode } = useSession()
  const { current } = useFace()
  const pathname = usePathname()
  if (!tabs) return null
  const items: { key: string; href: string; text: string }[] = tabs.map((tab) => ({ key: tab.key, href: tab.href, text: t(tab.key) }))
  if (mode === 'support' && current?.coordinator) items.splice(items.length - 1, 0, { key: 'coordinator', href: '/support/coordinator', text: tCoordinator('title') })
  return (
    <nav aria-label={t('label')} className="hidden self-stretch desk:flex">
      <ul className="m-0 flex list-none gap-6 p-0">
        {items.map((item) => {
          const on = isHere(pathname, item.href)
          return (
            <li key={item.key} className="flex">
              <Link href={item.href} aria-current={on ? 'page' : undefined} className={cx('flex items-center whitespace-nowrap text-body no-underline', spacingOf(item.text), on ? 'font-bold text-ink shadow-[inset_0_-2px_0_var(--color-night)]' : 'text-mist hover:text-ink')}>
                {item.text}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// nav: 相談を書いている途中など、ほかの画面へ移る入口を出さないときは false
export function AppHeader({ nav = true }: { nav?: boolean }) {
  const t = useTranslations('app.shell')
  const { state, mode, canSupport } = useSession()
  const { current } = useFace()
  const pathname = usePathname()
  // ログインする前に相談を書いている(相談は先に書き、届けるときにログインする。2026-11-17)
  const writingBeforeLogin = (state.status === 'anonymous' || state.status === 'needsOnboarding') && pathname.startsWith('/consult')
  return (
    <header className="app-full flex h-14 items-center border-b border-line bg-paper px-6 max-[22.5rem]:px-4 desk:h-16 desk:gap-8 desk:px-8">
      {/* 幅が足りないときは、名前だけを 2 行にする(360px・英語とスペイン語・文字「大きい」。「ログイン」は折らず、右にはみ出させない) */}
      <Link href={state.status === 'ready' ? '/home' : '/'} className="flex min-h-[44px] min-w-0 items-center gap-2 text-ink no-underline desk:shrink-0">
        <Mark />
        {/* 切り替えが出る人は、スマホの幅では名前を印だけにする(390px で名前と切り替えが折り返す) */}
        <span className={cx('font-logo text-lead font-[700] leading-[1.15] desk:whitespace-nowrap', canSupport && 'max-sm:sr-only')}>{t('brand')}</span>
      </Link>
      {nav && <HeaderNav />}
      <div className="ml-auto flex shrink-0 items-center desk:min-w-0 desk:shrink desk:gap-4">
        {canSupport && mode === 'support' && current?.kind === 'ORGANIZATION' && <span className="hidden max-w-[240px] truncate text-body text-mist desk:block">{current.label}</span>}
        {canSupport && <ModeSwitch />}
        {state.status === 'anonymous' && (
          <>
            <LanguageSwitcher />
            {/* 相談を書いている途中は出さない(ここから入ると書いた内容を預けずにホームへ進む。ログインは届けるボタンから) */}
            {pathname !== '/start' && !writingBeforeLogin && (
              <Link href="/start" className="-mr-2 flex min-h-[44px] items-center whitespace-nowrap pr-2 text-body font-bold text-night no-underline desk:mr-0 desk:px-2">
                {t('login')}
              </Link>
            )}
          </>
        )}
      </div>
    </header>
  )
}

// 4 つの幅は文字数に合わせて分け、字間は 1 割にそろえる(等分で字間 2 割だと、360px で「マイページ」がはみ出す。文字の大きさ「大きい」も同じ)
export function BottomTabs() {
  const t = useTranslations('app.tabs')
  const tabs = useTabs()
  const pathname = usePathname()
  if (!tabs) return null
  return (
    <nav aria-label={t('label')} className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper desk:hidden">
      <ul className="m-0 mx-auto flex max-w-[640px] list-none p-0 pb-[env(safe-area-inset-bottom)]">
        {tabs.map((tab) => {
          const on = isHere(pathname, tab.href)
          return (
            <li key={tab.key} className="flex-auto">
              <Link
                href={tab.href}
                aria-current={on ? 'page' : undefined}
                className={cx('flex min-h-[56px] flex-col items-center justify-center gap-1 text-note no-underline', spacingOf(t(tab.key)) && 'tracking-some', on ? 'font-bold text-night shadow-[inset_0_2px_0_var(--color-night)]' : 'text-mist')}
              >
                <LineIcon name={tab.icon} size={22} />
                {t(tab.key)}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// desk: パソコンの幅で、画面の端まで使う(コーディネーター・相談をさがす)。左右の段は画面が自分で組む
export function AppFrame({ children, tabs = true, desk = false }: { tone?: Tone; children: ReactNode; tabs?: boolean; desk?: boolean }) {
  return (
    <div className={cx('app-frame min-h-dvh bg-paper pb-28 text-body text-ink', desk ? 'desk:pb-0' : 'desk:pb-16')}>
      <AppHeader nav={tabs} />
      <main className="app-page">{children}</main>
      {tabs && <BottomTabs />}
    </div>
  )
}
