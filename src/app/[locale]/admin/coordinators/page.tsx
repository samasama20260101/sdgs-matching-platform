'use client'

// 運営｜コーディネーターの契約(#212)。契約書を取り交わしたことを確かめて使えるようにする・期間を直す・更新する・終える、
// 請求と入金の記録、コーディネーターから頼まれた「登録していない団体への連絡」。請求書そのものは会計のソフトで出す
import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AdminShell } from '@/components/admin/AdminShell'
import { Button, Card, Chip, cx, ErrorNote, Lead, SectionLabel, TextField } from '@/components/app/ui'
import { SelectField } from '@/components/coordinator/parts'
import { CONTRACT_PLANS, contractEndsOn, type ContractPlan } from '@/lib/domain/coordinator'
import { parseAreaKey } from '@/lib/domain/supportAreas'
import type { ContractView } from '@/lib/server/coordinatorSettings'

type State = 'REQUESTED' | 'ACTIVE' | 'UPCOMING' | 'OVER'
type Contract = ContractView & {
  requestedAt: string | null
  state: State
  renewal: { startsOn: string; endsOn: string } | null
  organization: { id: string; displayId: string; name: string; orgType: string; suspended: boolean }
  assignment: { municipality: string | null; nationwide: boolean; regions: string[]; issueAreas: string[] } | null
}
type Recruit = { id: string; status: string; createdAt: string; handledAt: string | null; caseDisplayId: string | null; entry: { name: string; phone: string | null; website: string | null }; coordinatorName: string | null }
type Payload = { today: string; plans: { plan: ContractPlan; feeYen: number | null; months: number }[]; contracts: Contract[]; recruits: Recruit[] }

const TABS = [['REQUESTED', '契約の確認待ち'], ['ACTIVE', '契約中'], ['OVER', '終了'], ['RECRUIT', '団体への連絡']] as const
type Tab = (typeof TABS)[number][0]
const PLAN_JA: Record<string, string> = { TRIAL: 'お試し契約', ANNUAL: '本契約' }
const TYPE_JA: Record<string, string> = { MUNICIPALITY: '市区町村', INTERMEDIARY: '中間支援団体' }
const SUBJECT_JA = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域' } as const
const JST_DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' })
const day = (v: string | null) => (v ? v.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, '$1/$2/$3') : '—')
const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const inTab = (c: Contract, tab: Tab) => c.state === tab || (tab === 'ACTIVE' && c.state === 'UPCOMING')

function PeriodForm({ initial, label, busy, onSubmit, onCancel }: { initial: { startsOn: string; endsOn: string }; label: string; busy: boolean; onSubmit: (p: { startsOn: string; endsOn: string }) => Promise<void>; onCancel: () => void }) {
  const [period, setPeriod] = useState(initial)
  return (
    <div className="flex flex-col gap-3 rounded-tool bg-steel-faint p-3">
      <div className="grid grid-cols-2 gap-2">
        <TextField label="開始日" type="date" value={period.startsOn} onChange={(e) => setPeriod({ ...period, startsOn: e.target.value })} />
        <TextField label="終了日" type="date" value={period.endsOn} onChange={(e) => setPeriod({ ...period, endsOn: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button tone="support" variant="outline" onClick={onCancel}>閉じる</Button>
        <Button tone="support" variant="night" disabled={busy || !period.startsOn || !period.endsOn || period.startsOn > period.endsOn} onClick={() => void onSubmit(period)}>{label}</Button>
      </div>
    </div>
  )
}

// nextStart: いま使っている契約があれば、その終わりの次の日(お試しのあいだに本契約を申し込んだとき)
function ContractCard({ c, today, nextStart, plans, onChanged }: { c: Contract; today: string; nextStart: string | null; plans: Payload['plans']; onChanged: () => Promise<void> }) {
  const tSdgs = useTranslations('sdgs')
  const endsFor = (plan: string, startsOn: string) => contractEndsOn(startsOn, plans.find((p) => p.plan === plan)?.months ?? 12)
  const [plan, setPlan] = useState<string>(c.plan)
  const [period, setPeriod] = useState({ startsOn: nextStart ?? today, endsOn: endsFor(c.plan, nextStart ?? today) })
  const [signed, setSigned] = useState(false)
  const [form, setForm] = useState<'period' | 'renew' | 'invoice' | 'end' | 'decline' | null>(null)
  const [invoice, setInvoice] = useState({ amount: '', billedOn: today, dueOn: '' })
  const [paying, setPaying] = useState<{ id: string; on: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (path: string, method: 'PATCH' | 'POST', json: unknown) => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(path, { method, json })
      setForm(null)
      setPaying(null)
      await onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '変更できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }
  const act = (json: Record<string, unknown>) => run(`/api/admin/coordinators/${c.id}`, 'PATCH', json)
  const a = c.assignment
  const issues = (a?.issueAreas ?? []).flatMap((k) => { const x = parseAreaKey(k); return x ? [`${SUBJECT_JA[x.subject]} ${x.goal} ${tSdgs(`area.${x.subject}.${x.goal}`)}`] : [] })
  const place = !a ? '未設定' : a.municipality ?? (a.regions.length > 0 ? a.regions.join('・') : '全国')
  return (
    <Card tone="support" className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="flex flex-col gap-0.5">
          <span className="text-t16 font-bold">{c.organization.name}</span>
          <span className="text-t12_5 text-mist">{TYPE_JA[c.organization.orgType] ?? c.organization.orgType} ・ {c.organization.displayId}</span>
        </span>
        <span className="flex flex-wrap gap-1">
          {c.organization.suspended && <Chip color="coral">団体が停止中(使えません)</Chip>}
          <Chip color={c.state === 'REQUESTED' ? 'tomoshibi' : c.state === 'ACTIVE' ? 'leaf' : 'outline'}>
            {c.state === 'REQUESTED' ? `${PLAN_JA[c.plan]}を希望` : c.state === 'UPCOMING' ? `${PLAN_JA[c.plan]} ${day(c.startsOn)} から` : `${PLAN_JA[c.plan]} ${day(c.endsOn)} まで`}
          </Chip>
        </span>
      </div>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-t13_5">
        <dt className="text-mist">担当</dt><dd className="m-0">{place}{a && !a.municipality && ` / ${issues.length > 0 ? issues.join('・') : 'すべての社会課題'}`}</dd>
        <dt className="text-mist">契約の窓口</dt><dd className="m-0 break-all">{c.contact.department} {c.contact.name} {c.contact.email}</dd>
        {c.requestedAt && <><dt className="text-mist">申し込み</dt><dd className="m-0">{JST_DAY.format(new Date(c.requestedAt))}</dd></>}
        {c.startsOn && <><dt className="text-mist">期間</dt><dd className="m-0">{day(c.startsOn)} 〜 {day(c.endsOn)}</dd></>}
      </dl>

      {c.state === 'REQUESTED' ? (
        <>
          <SelectField label="契約の種類" value={plan} onChange={(e) => { setPlan(e.target.value); setPeriod({ ...period, endsOn: endsFor(e.target.value, period.startsOn) }) }}>
            {CONTRACT_PLANS.map((p) => <option key={p} value={p}>{PLAN_JA[p]}</option>)}
          </SelectField>
          <div className="grid grid-cols-2 gap-2">
            <TextField label="開始日" type="date" value={period.startsOn} onChange={(e) => setPeriod({ startsOn: e.target.value, endsOn: e.target.value ? endsFor(plan, e.target.value) : period.endsOn })} />
            <TextField label="終了日" type="date" value={period.endsOn} onChange={(e) => setPeriod({ ...period, endsOn: e.target.value })} />
          </div>
          <label className="flex min-h-[44px] items-center gap-3 text-t14 font-bold"><input type="checkbox" className="h-5 w-5 accent-night" checked={signed} onChange={(e) => setSigned(e.target.checked)} />契約書を取り交わした</label>
          <Button tone="support" variant="night" disabled={busy || !signed || !period.startsOn || !period.endsOn || period.startsOn > period.endsOn} onClick={() => void act({ action: 'CONFIRM', plan, signed: true, ...period })}>契約を確認して、使えるようにする</Button>
          {form === 'decline' ? (
            <div className="grid grid-cols-2 gap-2">
              <Button tone="support" variant="outline" onClick={() => setForm(null)}>閉じる</Button>
              <Button tone="support" variant="danger" disabled={busy} onClick={() => void act({ action: 'DECLINE' })}>申し込みを見送る</Button>
            </div>
          ) : <Button tone="support" variant="quiet" className="self-start text-t13" onClick={() => setForm('decline')}>申し込みを見送る</Button>}
        </>
      ) : (
        <>
          {c.invoices.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-t13">
                <thead><tr className="text-left text-mist"><th className="py-1.5 pr-3 font-bold">請求日</th><th className="py-1.5 pr-3 font-bold">支払期限</th><th className="py-1.5 pr-3 text-right font-bold">請求額(税込)</th><th className="py-1.5 font-bold">入金</th></tr></thead>
                <tbody>
                  {c.invoices.map((i) => (
                    <tr key={i.id} className="border-t border-line">
                      <td className="py-2 pr-3">{day(i.billedOn)}</td>
                      <td className={cx('py-2 pr-3', !i.paidOn && i.dueOn < today && 'font-bold text-coral')}>{day(i.dueOn)}</td>
                      <td className="py-2 pr-3 text-right">{yen(i.amountYen)}</td>
                      <td className="py-2">
                        {i.paidOn
                          ? <span className="flex flex-wrap items-center gap-2">{day(i.paidOn)} 入金済み<button type="button" className="min-h-[44px] text-t12_5 font-bold text-night underline" onClick={() => void run(`/api/admin/coordinators/invoices/${i.id}`, 'PATCH', { paidOn: null })}>入金の記録を取り消す</button></span>
                          : <button type="button" className="min-h-[44px] font-bold text-night underline" onClick={() => setPaying({ id: i.id, on: today })}>入金を記録する</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {paying && (
            <div className="flex flex-wrap items-end gap-2 rounded-tool bg-steel-faint p-3">
              <TextField label="入金日" type="date" value={paying.on} onChange={(e) => setPaying({ ...paying, on: e.target.value })} className="flex-1" />
              <Button tone="support" variant="outline" onClick={() => setPaying(null)}>閉じる</Button>
              <Button tone="support" variant="night" disabled={busy || !paying.on} onClick={() => void run(`/api/admin/coordinators/invoices/${paying.id}`, 'PATCH', { paidOn: paying.on })}>記録する</Button>
            </div>
          )}
          {form === 'invoice' && (
            <div className="flex flex-col gap-3 rounded-tool bg-steel-faint p-3">
              <TextField label="請求額(税込・円)" inputMode="numeric" value={invoice.amount} onChange={(e) => setInvoice({ ...invoice, amount: e.target.value.replace(/[^0-9]/g, '') })} />
              <div className="grid grid-cols-2 gap-2">
                <TextField label="請求日" type="date" value={invoice.billedOn} onChange={(e) => setInvoice({ ...invoice, billedOn: e.target.value })} />
                <TextField label="支払期限" type="date" value={invoice.dueOn} onChange={(e) => setInvoice({ ...invoice, dueOn: e.target.value })} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button tone="support" variant="outline" onClick={() => setForm(null)}>閉じる</Button>
                <Button tone="support" variant="night" disabled={busy || !Number(invoice.amount) || !invoice.billedOn || !invoice.dueOn || invoice.billedOn > invoice.dueOn} onClick={() => void run(`/api/admin/coordinators/${c.id}/invoices`, 'POST', { amountYen: Number(invoice.amount), billedOn: invoice.billedOn, dueOn: invoice.dueOn })}>記録する</Button>
              </div>
            </div>
          )}
          {form === 'period' && c.startsOn && c.endsOn && <PeriodForm initial={{ startsOn: c.startsOn, endsOn: c.endsOn }} label="期間を変える" busy={busy} onCancel={() => setForm(null)} onSubmit={(p) => act({ action: 'CHANGE_PERIOD', ...p })} />}
          {form === 'renew' && c.renewal && <PeriodForm initial={c.renewal} label="本契約で更新する" busy={busy} onCancel={() => setForm(null)} onSubmit={(p) => act({ action: 'RENEW', ...p })} />}
          {form === 'end' && (
            <div className="flex flex-col gap-2 rounded-tool bg-steel-faint p-3">
              <Lead>契約を終えると、終了日が今日になり、コーディネーターの画面はすぐに使えなくなります。支援している相談は、最後まで続けられます。</Lead>
              <div className="grid grid-cols-2 gap-2">
                <Button tone="support" variant="outline" onClick={() => setForm(null)}>閉じる</Button>
                <Button tone="support" variant="danger" disabled={busy} onClick={() => void act({ action: 'END' })}>契約を終える</Button>
              </div>
            </div>
          )}
          {form === null && (
            <div className="flex flex-wrap gap-2">
              {c.plan === 'ANNUAL' && <Button tone="support" variant="outline" className="text-t13_5" onClick={() => setForm('invoice')}>請求を記録する</Button>}
              {c.status === 'ACTIVE' && c.renewal && <Button tone="support" variant="outline" className="text-t13_5" onClick={() => setForm('renew')}>契約を更新する</Button>}
              {c.status === 'ACTIVE' && <Button tone="support" variant="outline" className="text-t13_5" onClick={() => setForm('period')}>期間を変える</Button>}
              {c.status === 'ACTIVE' && c.state !== 'OVER' && <Button tone="support" variant="danger" className="text-t13_5" onClick={() => setForm('end')}>契約を終える</Button>}
            </div>
          )}
        </>
      )}
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}

function RecruitCard({ r, onChanged }: { r: Recruit; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  const done = async () => {
    setError(null)
    try {
      await apiFetch(`/api/admin/coordinators/recruits/${r.id}`, { method: 'PATCH' })
      await onChanged()
    } catch {
      setError('記録できませんでした。もう一度お試しください。')
    }
  }
  return (
    <Card tone="support" className="flex flex-col gap-2 p-4">
      <span className="flex items-start justify-between gap-2"><span className="text-t15 font-bold">{r.entry.name}</span>{r.handledAt && <Chip color="leaf">{JST_DAY.format(new Date(r.handledAt))} 連絡済み</Chip>}</span>
      <span className="text-t13 text-ink-soft">{[r.entry.phone && `電話 ${r.entry.phone}`, r.caseDisplayId && `相談 ${r.caseDisplayId}`, r.coordinatorName && `${r.coordinatorName}からの依頼`, JST_DAY.format(new Date(r.createdAt))].filter(Boolean).join(' ・ ')}</span>
      {r.entry.website && <a href={r.entry.website} target="_blank" rel="noopener noreferrer" className="text-t13 font-bold text-night">サイト</a>}
      {!r.handledAt && <Button tone="support" variant="outline" onClick={() => void done()}>連絡したと記録する</Button>}
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}

export default function AdminCoordinatorsPage() {
  const [tab, setTab] = useState<Tab>('REQUESTED')
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<Payload>('/api/admin/coordinators'), []))
  const count = (k: Tab) => k === 'RECRUIT' ? (data?.recruits ?? []).filter((r) => !r.handledAt).length : (data?.contracts ?? []).filter((c) => inTab(c, k)).length
  const contracts = (data?.contracts ?? []).filter((c) => inTab(c, tab))
  const recruits = [...(data?.recruits ?? [])].sort((a, b) => Number(a.handledAt !== null) - Number(b.handledAt !== null))
  const empty = tab === 'RECRUIT' ? recruits.length === 0 : contracts.length === 0
  const missingFee = data?.plans.find((p) => p.plan === 'ANNUAL')?.feeYen === null
  return (
    <AdminShell title="コーディネーターの契約">
      <div className="flex flex-wrap gap-1.5">
        {TABS.map(([k, label]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={cx('min-h-[44px] rounded-full px-3 text-t12_5 font-bold', tab === k ? 'bg-night text-white' : 'border border-line bg-paper')}>{label} {data ? count(k) : ''}</button>)}
      </div>
      {error !== null && <ErrorNote>読み込めませんでした</ErrorNote>}
      {missingFee && <Lead>本契約の年額がまだ設定されていません。申し込みの画面には「金額は運営からご案内します」と出ています。</Lead>}
      {tab === 'RECRUIT' && <SectionLabel>団体に伝えてよいのは、相談の社会課題と都道府県だけです</SectionLabel>}
      {data && empty && <Lead>ありません。</Lead>}
      {data && tab !== 'RECRUIT' && contracts.map((c) => <ContractCard key={`${c.id}${c.state}`} c={c} today={data.today} nextStart={data.contracts.find((x) => x.state === 'ACTIVE' && x.organization.id === c.organization.id)?.renewal?.startsOn ?? null} plans={data.plans} onChanged={reload} />)}
      {tab === 'RECRUIT' && recruits.map((r) => <RecruitCard key={r.id} r={r} onChanged={reload} />)}
    </AdminShell>
  )
}
