'use client'

// 運営｜会社の一覧(#207)。相談の提案に出す会社を、種類・地域・名前で絞って見る。間違いの報告を受けたら、ここですぐ掲載をやめる
import { useCallback, useState, type FormEvent } from 'react'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { COMPANY_SERVICES, COMPANY_SERVICE_KEYS, HIDE_REASON_MAX, NATIONWIDE, isCompanyServiceKey } from '@/lib/domain/companyServices'
import { jstDay } from '@/lib/domain/jstDate'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList, AdminTabs, Details, Inset } from '@/components/admin/parts'
import { Button, ErrorNote, Lead, SelectField, Spinner, TextArea, TextField } from '@/components/app/ui'
import type { AdminCompany, CompanyState } from '@/lib/server/companyListings'

type Page = { companies: AdminCompany[]; nextOffset: number | null }
type Region = { code: string; name_local: string }
const STATES: readonly { key: CompanyState; text: string }[] = [{ key: 'SHOWN', text: '掲載中' }, { key: 'HIDDEN', text: '運営が停止' }, { key: 'UNLISTED', text: '一覧の更新で外れた会社' }]

function Company({ c, areaName, onChanged }: { c: AdminCompany; areaName: string; onChanged: () => Promise<void> }) {
  const [reason, setReason] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (json: { action: 'HIDE'; reason: string } | { action: 'SHOW' }) => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/companies/${c.id}`, { method: 'PATCH', json })
      setReason(null)
      await onChanged()
    } catch {
      setError(json.action === 'HIDE' ? '掲載を停止できませんでした。もう一度お試しください。' : '掲載を再開できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <AdminItem
      title={c.name}
      facts={<><span>{isCompanyServiceKey(c.service_key) ? COMPANY_SERVICES[c.service_key] : c.service_key}</span><span>{areaName}</span></>}
      error={error}
      side={c.hidden_at ? <Button variant="outline" disabled={busy} onClick={() => void change({ action: 'SHOW' })}>掲載を再開する</Button> : reason === null ? <Button variant="danger" onClick={() => setReason('')}>掲載を停止する</Button> : (
        <Inset title="掲載を停止する">
          <Lead>この会社は、すべての種類と地域で表示されなくなります。</Lead>
          <TextArea compact label="理由(運営の記録にだけ残ります)" maxLength={HIDE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" disabled={busy} onClick={() => setReason(null)}>戻る</Button>
            <Button variant="danger" disabled={busy || reason.trim() === ''} onClick={() => void change({ action: 'HIDE', reason })}>停止する</Button>
          </div>
        </Inset>
      )}
    >
      <Details rows={[
        ['停止した理由', c.hidden_at && `${c.hidden_reason}(${jstDay(c.hidden_at)})`],
        ['サイト', <a key="site" href={c.website_url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-night">{c.website_url}</a>],
        ['所在地', c.address],
        ['法人番号', c.corporate_number],
        ['確認した日', jstDay(c.source_checked_at)],
        ['確認したページ', <span key="evidence" className="flex flex-col">{c.evidence_urls.map((url) => <a key={url} href={url} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-night">{url}</a>)}</span>],
      ]} />
    </AdminItem>
  )
}

function List() {
  const [state, setState] = useState<CompanyState>('SHOWN')
  const [service, setService] = useState('')
  const [area, setArea] = useState('')
  const [typed, setTyped] = useState('')
  const [name, setName] = useState('')
  const [offset, setOffset] = useState(0)
  const { data: regions } = useLoad(useCallback(() => apiFetch<{ regions: Region[] }>('/api/regions?country=JP&level=prefecture').then((d) => d.regions), []))
  const load = useCallback(() => apiFetch<Page>(`/api/admin/companies?${new URLSearchParams({ state, service, area, q: name, offset: String(offset) })}`), [state, service, area, name, offset])
  const { data, error, reload } = useLoad(load)
  const areaName = (code: string) => (code === NATIONWIDE ? '全国' : regions?.find((r) => r.code === code)?.name_local ?? code)
  // 絞り込みを変えたら、1 ページ目から見る
  const narrow = (change: () => void) => { change(); setOffset(0) }
  const search = (e: FormEvent) => { e.preventDefault(); narrow(() => setName(typed.trim())) }
  return (
    <>
      <AdminTabs label="掲載の状態" options={STATES} value={state} onChange={(v) => narrow(() => setState(v))} />
      <form onSubmit={search} className="grid items-end gap-4 desk:grid-cols-[1fr_1fr_1.5fr_auto]">
        <SelectField label="種類" value={service} onChange={(e) => narrow(() => setService(e.target.value))}>
          <option value="">すべて</option>
          {COMPANY_SERVICE_KEYS.map((key) => <option key={key} value={key}>{COMPANY_SERVICES[key]}</option>)}
        </SelectField>
        <SelectField label="地域" value={area} onChange={(e) => narrow(() => setArea(e.target.value))}>
          <option value="">すべて</option>
          <option value={NATIONWIDE}>全国</option>
          {regions?.map((r) => <option key={r.code} value={r.code}>{r.name_local}</option>)}
        </SelectField>
        <TextField label="会社名" maxLength={100} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" variant="outline">検索</Button>
      </form>
      {error ? <ErrorNote>読み込めませんでした。画面を開き直してください。</ErrorNote> : !data ? <Spinner /> : data.companies.length === 0 ? <Lead>該当する会社はありません。</Lead> : (
        <div className="pt-6"><AdminList>{data.companies.map((c) => <Company key={c.id} c={c} areaName={areaName(c.area_code)} onChanged={reload} />)}</AdminList></div>
      )}
      <div className="flex gap-4">
        {offset > 0 && <Button variant="outline" onClick={() => setOffset(Math.max(0, offset - 50))}>前の50件</Button>}
        {data?.nextOffset != null && <Button variant="outline" onClick={() => setOffset(data.nextOffset!)}>次の50件</Button>}
      </div>
    </>
  )
}

export default function AdminCompaniesPage() {
  return <AdminShell title="会社の一覧" tip="相談の内容に合うサービスがあるときに、支援団体と一緒に表示する会社です。緊急の相談、機微(慎重な扱いが必要)の相談、18歳未満の人の相談には表示しません。"><List /></AdminShell>
}
