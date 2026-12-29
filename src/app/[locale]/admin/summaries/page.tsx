'use client'

// 運営｜解決の要約(ナレッジ)。よい取り組みはモデルケースとして紹介する(11/5)
import { useCallback } from 'react'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { jstDay } from '@/lib/domain/jstDate'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList } from '@/components/admin/parts'
import { Lead, SectionLabel, Toggle } from '@/components/app/ui'

type Summary = { case_id: string; content: string; actions: string; aftermath: string; source: string; is_model_case: boolean; created_at: string; outcome_unused: boolean; cases: { display_id: string } | null }

function Part({ label, text }: { label: string; text: string }) {
  return text ? <section className="flex max-w-[720px] flex-col gap-1"><SectionLabel>{label}</SectionLabel><Lead>{text}</Lead></section> : null
}

export default function SummariesPage() {
  const fetchSummaries = useCallback(() => apiFetch<{ summaries: Summary[] }>('/api/admin/summaries').then((d) => d.summaries, () => [] as Summary[]), [])
  const { data: items, reload } = useLoad(fetchSummaries)
  const toggle = async (caseId: string, isModelCase: boolean) => {
    await apiFetch('/api/admin/summaries', { method: 'PATCH', json: { caseId, isModelCase } }).catch(() => undefined)
    await reload()
  }
  return (
    <AdminShell title="解決の要約" tip="解決した相談の内容と、相談者が記入した経過をまとめたものです(AI が作り、名前や連絡先は伏せています)。相談者と支え手のやりとりは、通信の秘密を守るため要約に使っていません。">
      {items?.length === 0 && <Lead>まだありません。</Lead>}
      {items && items.length > 0 && (
        <AdminList>
          {items.map((s) => (
            <AdminItem
              key={s.case_id}
              title={s.cases?.display_id ?? '—'}
              facts={<><span>{jstDay(s.created_at)}</span>{s.outcome_unused && <Link href={`/admin/cases/${s.case_id}`}>要約を作ったあとに、相談者が経過を記入しました</Link>}</>}
              side={<Toggle checked={s.is_model_case} onChange={(v) => void toggle(s.case_id, v)} label="モデルケースにする" description="運営用の目印です。相談者や支援団体の画面には表示されません" />}
            >
              <Part label="内容" text={s.content} />
              <Part label="行った対応" text={s.actions} />
              <Part label="その後" text={s.aftermath} />
            </AdminItem>
          ))}
        </AdminList>
      )}
    </AdminShell>
  )
}
