'use client'

// 運営の入口。運営はメールのコードで入ったあと、認証アプリのコード(2段階認証)を必ず通す(枠の AdminShell が出す)。
// 初めてのときはそこで認証アプリを登録する(HANDOFF の申し送り 1: 管理者に MFA がない)。運営の画面は日本語だけ
import { Link } from '@/i18n/navigation'
import { ADMIN_TASKS, AdminShell, useAdminTools, type AdminCounts } from '@/components/admin/AdminShell'
import { cx, RowArrow, Rows, SectionLabel } from '@/components/app/ui'

// 紺の面: いま待っている件数(画面の見直し 所見 14)
function WaitingBand({ counts }: { counts: AdminCounts | null }) {
  const total = counts ? ADMIN_TASKS.reduce((sum, t) => sum + counts[t.countKey], 0) : null
  return (
    <section aria-label="対応待ちの件数" className="bg-night text-white">
      <div className="flex max-w-[1120px] flex-col gap-6 px-6 py-6 max-[22.5rem]:px-4 desk:flex-row desk:items-end desk:gap-16 desk:px-10 desk:py-8">
        <p className="m-0 flex flex-col">
          <span className="text-body text-on-night">運営の対応待ち</span>
          <span className="text-hero font-light leading-[1.3]">{total ?? '—'}<span className="ml-1 text-body">件</span></span>
        </p>
        <ul className="m-0 grid list-none grid-cols-2 gap-x-8 gap-y-2 p-0 desk:flex desk:gap-12">
          {ADMIN_TASKS.map((t) => {
            const n = counts ? counts[t.countKey] : null
            return (
              <li key={t.href}>
                <Link href={t.href} className="flex min-h-[48px] flex-col text-white no-underline hover:underline">
                  <span className="text-note text-on-night">{t.title}</span>
                  <span className={cx('text-head leading-[1.4]', n === 0 && 'text-on-night')}>{n ?? '—'}<span className="ml-1 text-note">件</span></span>
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

function ToolRows({ label, tools }: { label: string; tools: readonly { href: string; title: string; note: string }[] }) {
  return (
    <section className="flex flex-col gap-4">
      <SectionLabel>{label}</SectionLabel>
      <Rows label={label}>
        {tools.map((t) => (
          <li key={t.href}>
            <Link href={t.href} className="flex min-h-[64px] items-center gap-4 py-2 text-ink no-underline hover:bg-kinari">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-bold">{t.title}</span>
                <span className="text-note text-mist">{t.note}</span>
              </span>
              <RowArrow />
            </Link>
          </li>
        ))}
      </Rows>
    </section>
  )
}

// 枠(AdminShell)の中で読む。ログインが済むまでは、どの道具を出すかが決まらない
function OtherTools() {
  return <ToolRows label="閲覧・管理" tools={useAdminTools()} />
}

export default function AdminHomePage() {
  return (
    <AdminShell title="運営のホーム" band={(counts) => <WaitingBand counts={counts} />}>
      <div className="grid gap-8 desk:grid-cols-2 desk:gap-10">
        <ToolRows label="対応するもの" tools={ADMIN_TASKS} />
        <OtherTools />
      </div>
    </AdminShell>
  )
}
