'use client'

// 運営｜分析
import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/client/api'
import { INTAKE_INDICATORS } from '@/lib/constants/intakeIndicators'
import { COMMUNITY_INTAKE_INDICATORS, COMPANY_INTAKE_INDICATORS } from '@/lib/constants/orgIntakeIndicators.generated'
import { AdminShell } from '@/components/admin/AdminShell'
import { Lead, Rows, SectionLabel, Tip } from '@/components/app/ui'

type Stats = { thisMonth: number; resolvedRate: number | null; unmatched: number; supporters: { organizations: number; individuals: number }; waitingByIndicator: [string, number][] }

// 指標の名前。同じ番号でも、個人・会社・地域で文が違うものがある(件数は番号ごとなので、違う文は全部並べる)
const indicatorText = (code: string) => [...new Set([INTAKE_INDICATORS, COMPANY_INTAKE_INDICATORS, COMMUNITY_INTAKE_INDICATORS].flatMap((list) => list.filter((o) => o.id === code).map((o) => o.text)))].join(' / ')

function Figure({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-body text-on-night">{label}</span>
      <span className="text-title font-light leading-[1.4]">{value}{unit && <span className="ml-1 text-body">{unit}</span>}</span>
    </div>
  )
}

export default function StatsPage() {
  const [s, setS] = useState<Stats | null>(null)
  useEffect(() => { apiFetch<Stats>('/api/admin/stats').then(setS).catch(() => setS(null)) }, [])
  const most = Math.max(1, ...(s?.waitingByIndicator ?? []).map(([, n]) => n))
  return (
    <AdminShell
      title="分析"
      band={() => (
        <section aria-label="いまの数" className="bg-night text-white">
          <div className="grid max-w-[1120px] grid-cols-2 gap-x-8 gap-y-6 px-6 py-6 max-[22.5rem]:px-4 desk:grid-cols-5 desk:px-10 desk:py-8">
            <Figure label="今月の相談" value={s?.thisMonth ?? '—'} unit="件" />
            <Figure label="解決まで届いた割合" value={s?.resolvedRate ?? '—'} unit="%" />
            <Figure label="24時間申し出なし" value={s?.unmatched ?? '—'} unit="件" />
            <Figure label="支援団体" value={s?.supporters.organizations ?? '—'} unit="団体" />
            <Figure label="個人の支え手" value={s?.supporters.individuals ?? '—'} unit="人" />
          </div>
        </section>
      )}
    >
      {s && (
        <section className="flex max-w-[880px] flex-col gap-4">
          <div className="flex items-center gap-2"><SectionLabel>待っている相談の多い指標</SectionLabel><Tip label="使い道">営業と、つなぎ先を集める順番を決めるときに見ます。</Tip></div>
          {s.waitingByIndicator.length === 0 ? <Lead>ありません。</Lead> : (
            <Rows>
              {s.waitingByIndicator.map(([code, n]) => (
                <li key={code} className="grid grid-cols-[minmax(0,1fr)_64px_40px] items-center gap-4 py-2 text-body desk:grid-cols-[minmax(0,1fr)_160px_48px]">
                  <span className="flex gap-4"><span className="w-12 shrink-0 text-note leading-[1.8] text-mist">{code}</span><span>{indicatorText(code)}</span></span>
                  <span aria-hidden className="h-2 bg-kinari"><span className="block h-2 bg-dawn" style={{ width: `${(n / most) * 100}%` }} /></span>
                  <span className="text-right">{n}件</span>
                </li>
              ))}
            </Rows>
          )}
        </section>
      )}
    </AdminShell>
  )
}
