'use client'

// 運営の画面の枠。運営で、2つ目の確認まで済んだときだけ中身を出す(済んでいなければ /admin で確認する)。日本語だけ
import type { MouseEvent, ReactNode } from 'react'
import { Link, usePathname } from '@/i18n/navigation'
import { RequireMe } from '@/components/app/RequireMe'
import { Card, cx, Heading, Lead, Screen } from '@/components/app/ui'

// 運営の道具。countKey のあるものは、運営のホームの札に待っている件数を出す(/api/admin/counts)。
export const ADMIN_TOOLS: readonly { href: string; title: string; note: string; countKey?: 'vetting' | 'coordinators' | 'indicators' | 'inquiries' }[] = [
  { href: '/admin/vetting', title: '審査', note: '支援団体の申し込み・面談・承認', countKey: 'vetting' },
  { href: '/admin/coordinators', title: 'コーディネーター', note: '契約の確認・請求と入金・団体への連絡', countKey: 'coordinators' },
  { href: '/admin/indicators', title: '指標の仕分け', note: '届けるときに AI が選んだ指標を確定する', countKey: 'indicators' },
  { href: '/admin/summaries', title: '解決の要約', note: '内容・手立て・その後のナレッジ' },
  { href: '/admin/inquiries', title: 'お問い合わせ', note: '退会・付け替え・困りごとの連絡', countKey: 'inquiries' },
  { href: '/admin/accounts', title: 'メールアドレスの変更', note: 'ログインできなくなった支援団体のメンバー' },
  { href: '/admin/stats', title: '分析', note: '今月の相談・解決の割合・待っている相談' },
  { href: '/admin/ledger', title: '指標の台帳', note: '相談の選択肢と緊急・機微の印(読むだけ)' },
  { href: '/admin/news', title: 'お知らせ', note: '書く・公開する・AI の下書き' },
]

// wide: 2 列の編集画面。canLeave: 書きかけがあるときに、上の道具へ移る前に確かめる(false なら移らない)
export function AdminShell({ title, wide = false, canLeave, children }: { title: string; wide?: boolean; canLeave?: () => boolean; children: ReactNode }) {
  const pathname = usePathname()
  const guard = (e: MouseEvent<HTMLAnchorElement>) => {
    if (canLeave && !canLeave()) e.preventDefault()
  }
  return (
    <RequireMe admin>
      {(me) => (
        <Screen tone="support" wide={wide}>
          <div className="flex flex-col gap-4 py-6">
            <nav className="flex flex-wrap gap-1.5 text-t12_5">
              <Link href="/admin" onClick={guard} className="font-bold text-night">運営</Link>
              {ADMIN_TOOLS.map((t) => (
                <Link key={t.href} href={t.href} onClick={guard} className={cx('rounded-full px-2.5 py-1 no-underline', pathname.startsWith(t.href) ? 'bg-night text-white' : 'bg-paper text-ink-soft')}>{t.title}</Link>
              ))}
            </nav>
            <Heading level={2}>{title}</Heading>
            {me.mfa.verified ? children : (
              <Card tone="support" className="p-4"><Lead>2つ目の確認がまだです(ログインするたびに要ります)。<Link href="/admin" className="text-night">運営の入口</Link>で認証アプリのコードを入れてください。</Lead></Card>
            )}
          </div>
        </Screen>
      )}
    </RequireMe>
  )
}
