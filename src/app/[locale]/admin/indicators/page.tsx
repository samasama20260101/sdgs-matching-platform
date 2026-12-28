'use client'

// 運営｜指標の仕分け。確定した指標だけが社会貢献の記録と地図に数えられる。解決済みの相談は記録が付け直される。
// 確定は取り消せる。候補をすべて決めて一覧から消えた相談は、相談の画面(/admin/cases/[id])で取り消す
import { useCallback, useState } from 'react'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList } from '@/components/admin/parts'
import { Button, Chip, Lead, Rows, SectionLabel, TextField } from '@/components/app/ui'

const SOURCE_LABEL: Record<string, string> = { SELF: '相談者が選んだ', ADMIN: '運営が追加した' }

type Item = { code: string; text: string; source?: string; confidence?: number | null; reason?: string | null }
type CaseQ = { id: string; displayId: string; title: string; status: string; subjectType: string; consulteeWithdrawn: boolean; summary: string; proposed: Item[]; confirmed: Item[] }

// 運営の画面は日本語だけ。状態と相談の主体を英字のまま出さない(画面の見直し 所見 14)
const SUBJECT_LABEL: Record<string, string> = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域', NATION: '国' }
const STATUS_LABEL: Record<string, string> = { OPEN: '受付中', MATCHED: '支援中', RESOLVED: '解決', CLOSED: '終了', CANCELLED: '取り消し' }

export default function IndicatorsPage() {
  const [add, setAdd] = useState<Record<string, string>>({})
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  // 決めてから一覧を読み直すまでは、どのボタンも押せない(続けて押して、古い一覧のまま別の操作をしないように)
  const [busy, setBusy] = useState(false)
  // 最後に決めた相談。一覧から消えたときに、取り消せる所を案内する
  const [decided, setDecided] = useState<{ id: string; displayId: string } | null>(null)
  const fetchCases = useCallback(() => apiFetch<{ cases: CaseQ[] }>('/api/admin/indicators').then((d) => d.cases, () => [] as CaseQ[]), [])
  const { data: cases, reload } = useLoad(fetchCases)
  const decide = async (caseId: string, code: string, decision: 'CONFIRM' | 'REJECT' | 'ADD' | 'UNDO') => {
    setError(null)
    setDecided(null)
    setBusy(true)
    try {
      await apiFetch('/api/admin/indicators', { method: 'POST', json: { caseId, code, decision } })
      if (decision === 'ADD') setAdd((prev) => ({ ...prev, [caseId]: '' }))
    } catch {
      setError({ id: caseId, text: decision === 'ADD' ? '追加できませんでした。番号を確認してください。' : '変更できませんでした。もう一度お試しください。' })
      setBusy(false)
      return
    }
    setDecided({ id: caseId, displayId: cases?.find((c) => c.id === caseId)?.displayId ?? '' })
    await reload()
    setBusy(false)
  }
  return (
    <AdminShell title="指標の仕分け" fresh={cases} tip="相談が届いたときに AI が選んだ指標を確認し、確定か除外を選びます。「相談者が選んだ」とあるのは、相談フォームに困りごとを選ぶ欄があった頃のものです。確定した指標だけが、地図と社会貢献の記録に集計されます。確定を取り消すと、確認待ちに戻ります。">
      {decided && cases && !cases.some((c) => c.id === decided.id) && (
        <div className="flex flex-wrap items-center gap-x-6">
          <Lead>{decided.displayId} の指標は、すべて確認しました。確定は、相談の画面で取り消せます。</Lead>
          <Link href={`/admin/cases/${decided.id}`} className="inline-flex min-h-[44px] items-center text-body text-night underline underline-offset-4">相談を開く</Link>
        </div>
      )}
      {cases?.length === 0 && <Lead>確認待ちの指標はありません。</Lead>}
      {cases && cases.length > 0 && (
        <AdminList>
          {cases.map((c) => (
            <AdminItem
              key={c.id}
              title={c.title || '相談者が退会した相談'}
              facts={<><span>{c.displayId}</span><span>{SUBJECT_LABEL[c.subjectType] ?? c.subjectType}</span><Chip color={c.status === 'RESOLVED' ? 'leaf' : 'steel'}>{STATUS_LABEL[c.status] ?? c.status}</Chip>{c.consulteeWithdrawn && <span>相談者は退会済み</span>}</>}
              error={error?.id === c.id ? error.text : null}
              side={
                <>
                  <SectionLabel>確定した指標</SectionLabel>
                  {c.confirmed.length === 0 ? <Lead>まだありません。</Lead> : <Rows>{c.confirmed.map((i) => <li key={i.code} className="flex items-center gap-4 py-2 text-body"><span className="shrink-0 text-leaf-ink">{i.code}</span><span className="min-w-0 flex-1">{i.text}</span><Button variant="quiet" disabled={busy} aria-label={`${i.code} の確定を取り消す`} onClick={() => void decide(c.id, i.code, 'UNDO')} className="shrink-0">取り消す</Button></li>)}</Rows>}
                  <div className="flex items-end gap-2">
                    <TextField label="番号で追加" value={add[c.id] ?? ''} onChange={(e) => setAdd({ ...add, [c.id]: e.target.value.trim() })} className="min-w-0 flex-1" />
                    <Button variant="outline" disabled={busy || !add[c.id]} onClick={() => void decide(c.id, add[c.id], 'ADD')}>追加</Button>
                  </div>
                </>
              }
            >
              <Lead>{c.summary || (c.consulteeWithdrawn ? '相談の内容は削除しました。' : '')}</Lead>
              {c.proposed.length > 0 && (
                <Rows label="確認待ちの指標">
                  {c.proposed.map((p) => (
                    <li key={`${p.source}${p.code}`} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
                      <span className="flex min-w-[220px] flex-1 flex-col gap-1">
                        <span className="text-body font-bold">{p.code} {p.text}</span>
                        <span className="text-note text-mist">{SOURCE_LABEL[p.source ?? ''] ?? 'AI が選んだ'}{p.reason ? `: ${p.reason}` : ''}</span>
                      </span>
                      <span className="flex gap-2">
                        <Button variant="night" disabled={busy} onClick={() => void decide(c.id, p.code, 'CONFIRM')}>確定</Button>
                        <Button variant="outline" disabled={busy} onClick={() => void decide(c.id, p.code, 'REJECT')}>除外</Button>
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
