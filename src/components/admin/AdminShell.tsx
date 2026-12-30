'use client'

// 運営の画面の枠(#219)。運営で、2段階認証まで済んだときだけ中身を出す(済んでいなければ、その場で確認する)。日本語だけ。
// パソコンの幅では左に道具の一覧と待っている件数を出したままにする。スマホの幅では、道具の一覧は運営のホームにだけ出す
import { useCallback, useEffect, type MouseEvent, type ReactNode } from 'react'
import { Link, usePathname } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { LineIcon } from '@/components/app/LineIcon'
import { Mark } from '@/components/app/Mark'
import { MfaGate } from '@/components/app/MfaGate'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe, useSession } from '@/components/app/SessionProvider'
import { Button, cx, Heading, Tip } from '@/components/app/ui'

export type AdminCounts = { referrals: number; vetting: number; coordinators: number; indicators: number; inquiries: number }
type AdminTool = { href: string; title: string; note: string; countKey?: keyof AdminCounts }

// 待っている件数があるもの(/api/admin/counts)と、見る・書くもの
export const ADMIN_TASKS: readonly (AdminTool & { countKey: keyof AdminCounts })[] = [
  // 相談者が連絡を待っているので、いちばん前に置く
  { href: '/admin/referrals', title: '団体に伝える相談', note: '相談者が「運営から伝えてもらう」を選んだ団体への連絡', countKey: 'referrals' },
  { href: '/admin/vetting', title: '審査', note: '支援団体の申し込み・面談・承認', countKey: 'vetting' },
  { href: '/admin/coordinators', title: 'コーディネーター', note: '契約の確認・請求と入金・団体への連絡', countKey: 'coordinators' },
  { href: '/admin/indicators', title: '指標の仕分け', note: '相談が届いたときに AI が選んだ指標を確定する', countKey: 'indicators' },
  { href: '/admin/inquiries', title: 'お問い合わせ', note: '退会・ログイン方法の変更・困りごとの連絡', countKey: 'inquiries' },
]
const ADMIN_TOOLS: readonly AdminTool[] = [
  { href: '/admin/news', title: 'お知らせ', note: '作成・公開・AI の下書き' },
  { href: '/admin/recruitments', title: '手伝いの募集', note: '支援団体が出した募集の確認・停止' },
  { href: '/admin/companies', title: '会社の一覧', note: '相談の提案に出す会社の確認・掲載の停止' },
  { href: '/admin/stats', title: '分析', note: '今月の相談・解決の割合・受付中の相談' },
  { href: '/admin/summaries', title: '解決の要約', note: '内容・対応・その後の記録' },
  { href: '/admin/ledger', title: '指標の台帳', note: '指標の一覧と緊急・機微の区分(閲覧のみ)' },
  { href: '/admin/accounts', title: 'メールアドレスの変更', note: 'ログインできなくなった支援団体のメンバー' },
]

// 手伝いの募集(#242)・会社の一覧(#207)は、その機能を開けている環境でだけ出す
export const useAdminTools = (): readonly AdminTool[] => {
  const me = useReadyMe()
  const closed = [me?.recruitmentsOpen !== true && '/admin/recruitments', me?.companyListings !== true && '/admin/companies']
  return ADMIN_TOOLS.filter((tool) => !closed.includes(tool.href))
}

type Guard = (e: MouseEvent<HTMLAnchorElement>) => void

function SideNav({ counts, guard }: { counts: AdminCounts | null; guard: Guard }) {
  const pathname = usePathname()
  const tools = useAdminTools()
  const item = (tool: AdminTool) => {
    const on = pathname.startsWith(tool.href)
    const n = tool.countKey && counts ? counts[tool.countKey] : 0
    return (
      <li key={tool.href}>
        <Link href={tool.href} onClick={guard} aria-current={on ? 'page' : undefined} className={cx('flex min-h-[44px] items-center justify-between gap-2 px-6 no-underline', on ? 'bg-paper font-bold text-ink shadow-[inset_3px_0_0_var(--color-night)]' : 'text-ink-soft hover:text-ink')}>
          {tool.title}
          {n > 0 && <span className="text-note font-bold text-coral">{n}<span className="sr-only">件が対応待ちです</span></span>}
        </Link>
      </li>
    )
  }
  return (
    <nav aria-label="運営メニュー" className="hidden border-r border-line bg-kinari desk:block">
      <div className="sticky top-0 flex flex-col gap-6 py-6">
        <ul className="m-0 list-none p-0">
          <li>
            <Link href="/admin" onClick={guard} aria-current={pathname === '/admin' ? 'page' : undefined} className={cx('flex min-h-[44px] items-center px-6 no-underline', pathname === '/admin' ? 'bg-paper font-bold text-ink shadow-[inset_3px_0_0_var(--color-night)]' : 'text-ink-soft hover:text-ink')}>ホーム</Link>
          </li>
        </ul>
        <div className="flex flex-col gap-1">
          <span className="px-6 text-note text-mist">対応するもの</span>
          <ul className="m-0 list-none p-0">{ADMIN_TASKS.map(item)}</ul>
        </div>
        <div className="flex flex-col gap-1">
          <span className="px-6 text-note text-mist">閲覧・管理</span>
          <ul className="m-0 list-none p-0">{tools.map(item)}</ul>
        </div>
      </div>
    </nav>
  )
}

// title: 画面の題 / tip: 仕組みの説明(題の横の i) / tools: 題の右に置く操作 / band: 題の上の紺の面(運営のホームだけ)
// fresh: 画面が読み直したデータ。変わるたびに、左の一覧の件数も数え直す
// canLeave: 書きかけがあるときに、ほかの道具へ移る前に確かめる(false なら移らない)
export function AdminShell({ title, tip, tools, band, fresh, canLeave, children }: { title: string; tip?: ReactNode; tools?: ReactNode; band?: (counts: AdminCounts | null) => ReactNode; fresh?: unknown; canLeave?: () => boolean; children: ReactNode }) {
  return (
    <RequireMe admin>
      {(me) => <Frame verified={me.mfa.verified} title={title} tip={tip} tools={tools} band={band} fresh={fresh} canLeave={canLeave}>{children}</Frame>}
    </RequireMe>
  )
}

function Frame({ verified, title, tip, tools, band, fresh, canLeave, children }: { verified: boolean } & Parameters<typeof AdminShell>[0]) {
  const { refresh, signOut } = useSession()
  const pathname = usePathname()
  const fetchCounts = useCallback(() => (verified ? apiFetch<AdminCounts>('/api/admin/counts') : Promise.resolve(null)), [verified])
  const { data: counts, reload } = useLoad(fetchCounts)
  useEffect(() => { if (fresh) void reload() }, [fresh, reload])
  const guard: Guard = (e) => { if (canLeave && !canLeave()) e.preventDefault() }
  return (
    <div className="flex min-h-dvh flex-col bg-paper text-body text-ink">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line px-6 max-[22.5rem]:px-4 desk:h-16">
        <Link href="/admin" onClick={guard} className="flex min-h-[44px] items-center gap-2 text-ink no-underline">
          <Mark />
          <span className="whitespace-nowrap font-logo text-lead font-[700]">明日もsamasama</span>
          <span className="text-body text-mist">運営</span>
        </Link>
        <Button variant="quiet" className="ml-auto" onClick={() => { if (!canLeave || canLeave()) void signOut() }}>ログアウト</Button>
      </header>
      <div className="grid flex-1 desk:grid-cols-[232px_minmax(0,1fr)]">
        <SideNav counts={counts} guard={guard} />
        <main className="flex min-w-0 flex-col">
          {verified && band?.(counts)}
          <div className="flex w-full max-w-[1120px] flex-col gap-6 px-6 pb-16 pt-6 max-[22.5rem]:px-4 desk:px-10 desk:pt-8">
            <div className="flex flex-col gap-2">
              {pathname !== '/admin' && <Link href="/admin" onClick={guard} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-mist no-underline hover:text-ink desk:hidden"><LineIcon name="back" size={20} />運営のホーム</Link>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="flex items-center gap-2"><Heading>{title}</Heading>{tip && <Tip label={`${title}について`}>{tip}</Tip>}</span>
                {verified && tools && <span className="ml-auto flex flex-wrap items-center gap-4">{tools}</span>}
              </div>
            </div>
            {verified ? children : <div className="max-w-[480px]"><MfaGate onVerified={refresh} purpose="admin" /></div>}
          </div>
        </main>
      </div>
    </div>
  )
}
