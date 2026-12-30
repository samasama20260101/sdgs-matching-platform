// 画面の下のリンク(公開ページ)。会社のサイトは別のホストなので素の <a>
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'

export function Footer() {
  const t = useTranslations('app.footer')
  const links = [
    { href: '/news', key: 'news' },
    { href: '/story', key: 'story' },
    { href: '/supporters', key: 'supporters' },
    { href: '/contact', key: 'contact' },
    { href: '/terms', key: 'terms' },
    { href: '/supporter-terms', key: 'supporterTerms' },
    { href: '/privacy', key: 'privacy' },
  ] as const
  return (
    <footer className="mt-8 flex flex-col gap-2 border-t border-line py-4 text-note text-mist">
      <nav className="flex flex-wrap gap-x-4">
        {links.map((l) => <Link key={l.key} href={l.href} className="inline-flex min-h-[32px] items-center text-mist no-underline hover:underline">{t(l.key)}</Link>)}
        <a href="https://www.samasama.site" className="inline-flex min-h-[32px] items-center text-mist no-underline hover:underline" rel="noopener">{t('company')}</a>
        {/* ナミアは会社のサイトの後ろに置く(2026-11-23 代表の要望。#161) */}
        <Link href="/namia" className="inline-flex min-h-[32px] items-center text-mist no-underline hover:underline">{t('namia')}</Link>
      </nav>
      <span>{t('copyright')}</span>
    </footer>
  )
}
