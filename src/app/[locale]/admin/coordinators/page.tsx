'use client'

// 運営｜コーディネーターの契約(#212)。契約書を取り交わしたことを確かめて使えるようにする・期間を直す・更新する・終える、
// 請求と入金の記録、コーディネーターから頼まれた「登録していない団体への連絡」。請求書そのものは会計のソフトで出す
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList, AdminTabs, Details, Inset } from '@/components/admin/parts'
import { jstDay } from '@/lib/domain/jstDate'
import { Button, Chip, cx, ErrorNote, Lead, SectionLabel, SelectField, TextField } from '@/components/app/ui'
import { CONTRACT_PLANS, contractEndsOn, COORDINATOR_KIND_JA, END_REASONS, type ContractPlan, type CoordinatorOrgType, type EndReason } from '@/lib/domain/coordinator'
import { parseAreaKey } from '@/lib/domain/supportAreas'
import type { ContractView } from '@/lib/server/coordinatorSettings'

type State = 'REQUESTED' | 'ACTIVE' | 'UPCOMING' | 'OVER'
type Contract = ContractView & {
  requestedAt: string | null
  endReason: EndReason | null
  terms: { version: string; agreedAt: string } | null
  // 同じ申込者のほかの団体に、お試しがある
  otherTrial: boolean
  ongoing: { supporting: number; proxies: { id: string; displayId: string }[] }
  leftover: boolean
  state: State
  renewal: { startsOn: string; endsOn: string } | null
  organization: { id: string; displayId: string; name: string; orgType: CoordinatorOrgType; suspended: boolean }
  assignment: { municipality: string | null; nationwide: boolean; regions: string[]; issueAreas: string[] } | null
}
type Recruit = { id: string; status: string; createdAt: string; handledAt: string | null; caseDisplayId: string | null; entry: { name: string; phone: string | null; website: string | null }; coordinatorName: string | null }
type Payload = { today: string; plans: { plan: ContractPlan; feeYen: number | null; months: number }[]; contracts: Contract[]; recruits: Recruit[] }

const TABS = [['REQUESTED', '契約の確認待ち'], ['ACTIVE', '契約中'], ['OVER', '終了'], ['RECRUIT', '団体への連絡']] as const
type Tab = (typeof TABS)[number][0]
const PLAN_JA: Record<string, string> = { TRIAL: 'お試し契約', ANNUAL: '本契約' }
const END_REASON_JA: Record<EndReason, string> = { EXPIRED: '満了による終了', CONVENIENCE: '都合による終了', VIOLATION: '違反による解除' }
const KEEPS_ON = '支援中の相談と、引き継ぎ前の代理の相談には、終了後も続けて対応できます。'
const SUBJECT_JA = { PERSON: '個人', COMPANY: '会社', COMMUNITY: '地域' } as const
const day = (v: string | null) => (v ? v.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, '$1/$2/$3') : '—')
const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const inTab = (c: Contract, tab: Tab) => c.state === tab || (tab === 'ACTIVE' && c.state === 'UPCOMING')

type Period = { startsOn: string; endsOn: string }
const validPeriod = (p: Period) => Boolean(p.startsOn && p.endsOn && p.startsOn <= p.endsOn)

function DateRange({ value, onChange }: { value: Period; onChange: (p: Period, changed: keyof Period) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 desk:grid-cols-1 desk:gap-4">
      <TextField label="開始日" type="date" value={value.startsOn} onChange={(e) => onChange({ ...value, startsOn: e.target.value }, 'startsOn')} />
      <TextField label="終了日" type="date" value={value.endsOn} onChange={(e) => onChange({ ...value, endsOn: e.target.value }, 'endsOn')} />
    </div>
  )
}

// 途中で開いた入力の、決める操作とやめる操作
function FormButtons({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  return <div className="flex flex-col gap-2">{children}<Button variant="outline" onClick={onCancel}>閉じる</Button></div>
}

function PeriodForm({ initial, label, busy, onSubmit, onCancel }: { initial: { startsOn: string; endsOn: string }; label: string; busy: boolean; onSubmit: (p: { startsOn: string; endsOn: string }) => Promise<void>; onCancel: () => void }) {
  const [period, setPeriod] = useState(initial)
  return (
    <Inset title={label}>
      <DateRange value={period} onChange={setPeriod} />
      <FormButtons onCancel={onCancel}><Button variant="night" disabled={busy || !validPeriod(period)} onClick={() => void onSubmit(period)}>{label}</Button></FormButtons>
    </Inset>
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
  const [reason, setReason] = useState<EndReason | null>(null)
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
  const requested = (
    <>
      <SelectField label="契約の種類" value={plan} onChange={(e) => { setPlan(e.target.value); setPeriod({ ...period, endsOn: endsFor(e.target.value, period.startsOn) }) }}>
        {CONTRACT_PLANS.map((p) => <option key={p} value={p}>{PLAN_JA[p]}</option>)}
      </SelectField>
      <DateRange value={period} onChange={(p, changed) => setPeriod(changed === 'startsOn' && p.startsOn ? { ...p, endsOn: endsFor(plan, p.startsOn) } : p)} />
      <label className="flex min-h-[44px] items-center gap-3 text-body font-bold"><input type="checkbox" className="h-5 w-5 shrink-0 accent-night" checked={signed} onChange={(e) => setSigned(e.target.checked)} />契約書を取り交わした</label>
      <Button variant="night" disabled={busy || !signed || !validPeriod(period)} onClick={() => void act({ action: 'CONFIRM', plan, signed: true, ...period })}>契約を有効にする</Button>
      {form === 'decline'
        ? <FormButtons onCancel={() => setForm(null)}><Button variant="danger" disabled={busy} onClick={() => void act({ action: 'DECLINE' })}>申し込みを見送る</Button></FormButtons>
        : <Button variant="quiet" className="self-start" onClick={() => setForm('decline')}>見送る</Button>}
    </>
  )
  const running = (
    <>
      {paying && (
        <Inset title="入金を記録する">
          <TextField label="入金日" type="date" value={paying.on} onChange={(e) => setPaying({ ...paying, on: e.target.value })} />
          <FormButtons onCancel={() => setPaying(null)}><Button variant="night" disabled={busy || !paying.on} onClick={() => void run(`/api/admin/coordinators/invoices/${paying.id}`, 'PATCH', { paidOn: paying.on })}>記録する</Button></FormButtons>
        </Inset>
      )}
      {form === 'invoice' && (
        <Inset title="請求を記録する">
          <TextField label="請求額(税込・円)" inputMode="numeric" value={invoice.amount} onChange={(e) => setInvoice({ ...invoice, amount: e.target.value.replace(/[^0-9]/g, '') })} />
          <TextField label="請求日" type="date" value={invoice.billedOn} onChange={(e) => setInvoice({ ...invoice, billedOn: e.target.value })} />
          <TextField label="支払期限" type="date" value={invoice.dueOn} onChange={(e) => setInvoice({ ...invoice, dueOn: e.target.value })} />
          <FormButtons onCancel={() => setForm(null)}><Button variant="night" disabled={busy || !Number(invoice.amount) || !invoice.billedOn || !invoice.dueOn || invoice.billedOn > invoice.dueOn} onClick={() => void run(`/api/admin/coordinators/${c.id}/invoices`, 'POST', { amountYen: Number(invoice.amount), billedOn: invoice.billedOn, dueOn: invoice.dueOn })}>記録する</Button></FormButtons>
        </Inset>
      )}
      {form === 'period' && c.startsOn && c.endsOn && <PeriodForm initial={{ startsOn: c.startsOn, endsOn: c.endsOn }} label="期間を変更する" busy={busy} onCancel={() => setForm(null)} onSubmit={(p) => act({ action: 'CHANGE_PERIOD', ...p })} />}
      {form === 'renew' && c.renewal && <PeriodForm initial={c.renewal} label="本契約で更新する" busy={busy} onCancel={() => setForm(null)} onSubmit={(p) => act({ action: 'RENEW', ...p })} />}
      {form === 'end' && (
        <Inset title="契約を終了する">
          <Details rows={[['支援中の相談', `${c.ongoing.supporting}件`], ['引き継ぎ前の代理の相談', `${c.ongoing.proxies.length}件`]]} />
          <SelectField label="終了の理由" value={reason ?? ''} onChange={(e) => setReason((e.target.value || null) as EndReason | null)}>
            <option value="">選んでください</option>
            {END_REASONS.map((r) => <option key={r} value={r}>{END_REASON_JA[r]}</option>)}
          </SelectField>
          <Lead>コーディネーターの画面はすぐに使えなくなり、この団体の申し出のうち、まだ選ばれていないものは取り下げられます。終了した契約は元に戻せません。</Lead>
          {reason && <Lead>{reason === 'VIOLATION'
            ? '団体の利用も停止するため、この団体は、代理で登録した相談を開けなくなります。支援中の相談では、この団体の支援が終わります。ほかに支え手がいる相談は、その支え手が続けます。ほかに支え手がいない相談は受付中に戻り、新しい申し出を待ちます。相談者には、この団体が支援を続けられなくなったことをお知らせします。'
            : KEEPS_ON}</Lead>}
          {reason === 'VIOLATION' && c.ongoing.proxies.length > 0 && <Lead>引き継ぎ前の代理の相談の本人には、お知らせが届きません。本人から問い合わせがあったら、本人であることを確認してから、相談の画面で引き継ぎコードを発行してください。</Lead>}
          <FormButtons onCancel={() => setForm(null)}><Button variant="danger" disabled={busy || !reason} onClick={() => void act({ action: 'END', reason })}>{reason === 'VIOLATION' ? '契約を解除して利用を停止する' : '契約を終了する'}</Button></FormButtons>
        </Inset>
      )}
      {form === null && !paying && (
        <div className="flex flex-col gap-2">
          {c.plan === 'ANNUAL' && <Button variant="outline" onClick={() => setForm('invoice')}>請求を記録する</Button>}
          {c.status === 'ACTIVE' && c.renewal && <Button variant="outline" onClick={() => setForm('renew')}>契約を更新する</Button>}
          {c.status === 'ACTIVE' && <Button variant="outline" onClick={() => setForm('period')}>期間を変更する</Button>}
          {c.status === 'ACTIVE' && c.state !== 'OVER' && <Button variant="danger" onClick={() => setForm('end')}>契約を終了する</Button>}
        </div>
      )}
    </>
  )
  return (
    <AdminItem
      title={c.organization.name}
      facts={
        <>
          <Chip color={c.state === 'REQUESTED' ? 'tomoshibi' : c.state === 'ACTIVE' ? 'leaf' : 'steel'}>
            {c.state === 'REQUESTED' ? `${PLAN_JA[c.plan]}を希望` : c.state === 'UPCOMING' ? `${PLAN_JA[c.plan]} ${day(c.startsOn)} から` : `${PLAN_JA[c.plan]} ${day(c.endsOn)} まで`}
          </Chip>
          {c.leftover && <Chip color="coral">終了から90日超・引き継ぎ前の相談あり</Chip>}
          {c.otherTrial && <Chip color="coral">同じ申込者の別の団体にお試しあり</Chip>}
          {c.organization.suspended && <Chip color="coral">団体が停止中(使えません)</Chip>}
          <span>{COORDINATOR_KIND_JA[c.organization.orgType]}</span>
          <span>{c.organization.displayId}</span>
        </>
      }
      error={error}
      side={c.state === 'REQUESTED' ? requested : running}
    >
      <Details rows={[
        ['担当', `${place}${a && !a.municipality ? ` / ${issues.length > 0 ? issues.join('・') : 'すべての社会課題'}` : ''}`],
        ['契約の窓口', [c.contact.department, c.contact.name, c.contact.email].filter(Boolean).join('\n')],
        ['申し込み', c.requestedAt && jstDay(c.requestedAt)],
        ['約款への同意', c.terms && `版 ${c.terms.version}(${jstDay(c.terms.agreedAt)})`],
        ['期間', c.startsOn && `${day(c.startsOn)} 〜 ${day(c.endsOn)}`],
        ['終了の理由', c.endReason && END_REASON_JA[c.endReason]],
        ['引き継ぎ前の代理の相談', c.state !== 'REQUESTED' && c.ongoing.proxies.length > 0 && (
          <span className="flex flex-wrap gap-x-4">{c.ongoing.proxies.map((x) => <Link key={x.id} href={`/admin/cases/${x.id}`} className="inline-flex min-h-[44px] items-center text-night underline underline-offset-4">{x.displayId}</Link>)}</span>
        )],
      ]} />
      {c.state !== 'REQUESTED' && c.invoices.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>請求と入金</SectionLabel>
          {/* スマホの幅では 1 件を 2 段に組む(表を横に送らせない) */}
          <ul className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
            {c.invoices.map((i) => {
              const late = !i.paidOn && i.dueOn < today
              return (
                <li key={i.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 text-body desk:grid-cols-[112px_minmax(0,1fr)_minmax(0,1.4fr)]">
                  <span className="text-lead max-desk:col-start-1">{yen(i.amountYen)}</span>
                  <span className="flex flex-col text-note text-mist max-desk:row-start-2"><span>請求日 {day(i.billedOn)}</span><span className={cx(late && 'font-bold text-coral')}>支払期限 {day(i.dueOn)}{late && '(過ぎています)'}</span></span>
                  <span className="flex flex-wrap items-center justify-end gap-x-4 max-desk:row-span-2 max-desk:row-start-1 max-desk:flex-col max-desk:items-end">
                    {i.paidOn
                      ? <><span className="text-leaf-ink">{day(i.paidOn)} 入金済み</span><Button variant="quiet" onClick={() => void run(`/api/admin/coordinators/invoices/${i.id}`, 'PATCH', { paidOn: null })}>入金の記録を取り消す</Button></>
                      : <Button variant="quiet" onClick={() => { setForm(null); setPaying({ id: i.id, on: today }) }}>入金を記録する</Button>}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </AdminItem>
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
    <AdminItem
      title={r.entry.name}
      facts={r.handledAt ? <Chip color="leaf">{jstDay(r.handledAt)} 連絡済み</Chip> : <Chip color="tomoshibi">未連絡</Chip>}
      error={error}
      side={!r.handledAt && <Button variant="outline" onClick={() => void done()}>連絡済みにする</Button>}
    >
      <Details rows={[
        ['電話', r.entry.phone],
        ['サイト', r.entry.website && <a href={r.entry.website} target="_blank" rel="noopener noreferrer" className="break-all text-night">{r.entry.website}</a>],
        ['相談', r.caseDisplayId],
        ['依頼者', r.coordinatorName],
        ['依頼日', jstDay(r.createdAt)],
      ]} />
    </AdminItem>
  )
}

export default function AdminCoordinatorsPage() {
  const [tab, setTab] = useState<Tab>('REQUESTED')
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<Payload>('/api/admin/coordinators'), []))
  const count = (k: Tab) => k === 'RECRUIT' ? (data?.recruits ?? []).filter((r) => !r.handledAt).length : (data?.contracts ?? []).filter((c) => inTab(c, k)).length
  const contracts = (data?.contracts ?? []).filter((c) => inTab(c, tab))
  const recruits = [...(data?.recruits ?? [])].sort((a, b) => Number(a.handledAt !== null) - Number(b.handledAt !== null))
  const empty = tab === 'RECRUIT' ? recruits.length === 0 : contracts.length === 0
  const leftover = [...new Set((data?.contracts ?? []).filter((c) => c.leftover).map((c) => c.organization.name))]
  const missingFee = data?.plans.find((p) => p.plan === 'ANNUAL')?.feeYen === null
  return (
    <AdminShell title="コーディネーター" fresh={data}>
      <AdminTabs label="契約の状態" options={TABS.map(([key, text]) => ({ key, text, count: data ? count(key) : undefined }))} value={tab} onChange={setTab} />
      {error !== null && <ErrorNote>読み込めませんでした</ErrorNote>}
      {leftover.length > 0 && <Lead>契約の終了から90日を過ぎても、本人が引き継いでいない代理の相談があります。「終了」の一覧で相談を開き、状況を団体に確認してください: {leftover.join('、')}</Lead>}
      {missingFee && tab !== 'RECRUIT' && <Lead>本契約の年額がまだ設定されていません。申し込みの画面には「金額は運営からご案内します」と表示されています。</Lead>}
      {tab === 'RECRUIT' && <Lead>コーディネーターから依頼された、未登録の団体への連絡です。団体に伝えてよいのは、相談の社会課題と都道府県だけです。</Lead>}
      {data && empty && <Lead>ありません。</Lead>}
      {data && !empty && (
        <AdminList>
          {tab === 'RECRUIT'
            ? recruits.map((r) => <RecruitCard key={r.id} r={r} onChanged={reload} />)
            : contracts.map((c) => <ContractCard key={`${c.id}${c.state}`} c={c} today={data.today} nextStart={data.contracts.find((x) => x.state === 'ACTIVE' && x.organization.id === c.organization.id)?.renewal?.startsOn ?? null} plans={data.plans} onChanged={reload} />)}
        </AdminList>
      )}
    </AdminShell>
  )
}
