'use client'

// 運営｜指標の仕分け。確定した指標だけが社会貢献の記録と地図に数えられる。解決済みの相談は記録が付け直される
import { useCallback, useState } from 'react'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList } from '@/components/admin/parts'
import { Button, Chip, Lead, Rows, SectionLabel, TextField } from '@/components/app/ui'

type Item = { code: string; text: string; source?: string; confidence?: number | null; reason?: string | null }
type CaseQ = { id: string; displayId: string; title: string; status: string; subjectType: string; consulteeWithdrawn: boolean; summary: string; proposed: Item[]; confirmed: Item[] }

// 運営の画面は日本語だけ。状態と相談の主体を英字のまま出さない(画面の見直し 所見 14)
const SUBJECT_LABEL: Record<string, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域', NATION: '国' }
const STATUS_LABEL: Record<string, string> = { OPEN: '受付中', MATCHED: '一緒に進めている', RESOLVED: '解決', CLOSED: '終了', CANCELLED: '取り消し' }

export default function IndicatorsPage() {
  const [add, setAdd] = useState<Record<string, string>>({})
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  const fetchCases = useCallback(() => apiFetch<{ cases: CaseQ[] }>('/api/admin/indicators').then((d) => d.cases, () => [] as CaseQ[]), [])
  const { data: cases, reload } = useLoad(fetchCases)
  const decide = async (caseId: string, code: string, decision: 'CONFIRM' | 'REJECT' | 'ADD') => {
    setError(null)
    try {
      await apiFetch('/api/admin/indicators', { method: 'POST', json: { caseId, code, decision } })
      if (decision === 'ADD') setAdd((prev) => ({ ...prev, [caseId]: '' }))
    } catch {
      setError({ id: caseId, text: decision === 'ADD' ? '足せませんでした。番号を確かめてください。' : '変えられませんでした。もう一度お試しください。' })
      return
    }
    await reload()
  }
  return (
    <AdminShell title="指標の仕分け" fresh={cases} tip="相談が届いたときに AI が選んだ指標を、確かめて決めます。「相談者」とあるのは、相談フォームに困りごとを選ぶ欄があった頃に相談者が選んだものです。確定した指標だけが、地図と社会貢献の記録に数えられます。">
      {cases?.length === 0 && <Lead>確かめ待ちはありません。</Lead>}
      {cases && cases.length > 0 && (
        <AdminList>
          {cases.map((c) => (
            <AdminItem
              key={c.id}
              title={c.title || '相談者が退会した相談'}
              facts={<><span>{c.displayId}</span><span>{SUBJECT_LABEL[c.subjectType] ?? c.subjectType}</span><Chip color={c.status === 'RESOLVED' ? 'leaf' : 'steel'}>{STATUS_LABEL[c.status] ?? c.status}</Chip>{c.consulteeWithdrawn && <span>相談者は退会</span>}</>}
              error={error?.id === c.id ? error.text : null}
              side={
                <>
                  <SectionLabel>確定した指標</SectionLabel>
                  {c.confirmed.length === 0 ? <Lead>まだありません。</Lead> : <Rows>{c.confirmed.map((i) => <li key={i.code} className="flex gap-4 py-2 text-body"><span className="shrink-0 text-leaf-ink">{i.code}</span><span>{i.text}</span></li>)}</Rows>}
                  <div className="flex items-end gap-2">
                    <TextField label="番号で足す" value={add[c.id] ?? ''} onChange={(e) => setAdd({ ...add, [c.id]: e.target.value.trim() })} className="min-w-0 flex-1" />
                    <Button variant="outline" disabled={!add[c.id]} onClick={() => void decide(c.id, add[c.id], 'ADD')}>足す</Button>
                  </div>
                </>
              }
            >
              <Lead>{c.summary || (c.consulteeWithdrawn ? '相談の内容は消しました。' : '')}</Lead>
              {c.proposed.length > 0 && (
                <Rows label="確かめ待ちの指標">
                  {c.proposed.map((p) => (
                    <li key={`${p.source}${p.code}`} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
                      <span className="flex min-w-[220px] flex-1 flex-col gap-1">
                        <span className="text-body font-bold">{p.code} {p.text}</span>
                        <span className="text-note text-mist">{p.source === 'SELF' ? '相談者が選んだ' : 'AI が選んだ'}{p.reason ? `: ${p.reason}` : ''}</span>
                      </span>
                      <span className="flex gap-2">
                        <Button variant="night" onClick={() => void decide(c.id, p.code, 'CONFIRM')}>確定</Button>
                        <Button variant="outline" onClick={() => void decide(c.id, p.code, 'REJECT')}>外す</Button>
                      </span>
                    </li>
                  ))}
                </Rows>
              )}
            </AdminItem>
          ))}
        </AdminList>
      )}
    </AdminShell>
  )
}
