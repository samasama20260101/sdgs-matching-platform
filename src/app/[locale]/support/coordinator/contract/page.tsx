'use client'

// コーディネーターの「契約と支払い」(#212): いまの契約・次の契約・本契約の申し込み・請求と入金・契約の窓口。
// 支払いは請求書による振込だけで、アプリの中では受け取らない
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { Button, Card, Chip, ErrorNote, Lead, SectionLabel, Spinner, TextField } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { dayText } from '@/components/coordinator/parts'
import type { FaceOption } from '@/components/support/useFace'
import type { CoordinatorSettings } from '@/lib/server/coordinatorSettings'

const TAX_PERCENT = 10
type Contact = { department: string; name: string; email: string }

function ContactCard({ face, contact, canEdit, onSaved }: { face: string; contact: Contact; canEdit: boolean; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  const [draft, setDraft] = useState<Contact | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!draft) return
    if (!draft.department.trim() || !draft.name.trim() || !draft.email.trim()) return setError(t('contract.contactRequired'))
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/support/coordinator/contract', { method: 'PATCH', json: { face, contact: draft } })
      await onSaved()
      setDraft(null)
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'INVALID' ? t('contract.contactRequired') : t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>{t('contract.contact')}</SectionLabel>
      <Card tone="support" className="flex flex-col gap-3 p-4">
        {draft ? (
          <>
            <TextField label={t('contract.department')} value={draft.department} maxLength={100} onChange={(e) => setDraft({ ...draft, department: e.target.value })} />
            <TextField label={t('contract.person')} value={draft.name} maxLength={100} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <TextField label={t('contract.email')} hint={t('contract.emailNote')} type="email" value={draft.email} maxLength={254} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <ErrorNote>{error}</ErrorNote>
            <div className="grid grid-cols-2 gap-2">
              <Button tone="support" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError(null) }}>{t('cancel')}</Button>
              <Button tone="support" variant="night" disabled={busy} onClick={() => void save()}>{t('save')}</Button>
            </div>
          </>
        ) : (
          <>
            <Row label={t('contract.department')}>{contact.department}</Row>
            <Row label={t('contract.person')}>{contact.name}</Row>
            <Row label={t('contract.email')}><span className="break-all">{contact.email}</span></Row>
            {canEdit && <Button tone="support" variant="outline" onClick={() => setDraft({ ...contact })}>{t('edit')}</Button>}
          </>
        )}
      </Card>
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <span className="flex flex-col gap-0.5"><span className="text-t12_5 text-mist">{label}</span><span className="text-t14_5 font-bold">{children}</span></span>
}

function Contract({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<CoordinatorSettings>(`/api/support/coordinator/settings?face=${encodeURIComponent(face.key)}`), [face.key]))
  const [busy, setBusy] = useState(false)
  const [applyError, setApplyError] = useState(false)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  const c = data.contract
  if (!c) return <Card tone="support" className="p-4"><Lead>{t('notAvailable')}</Lead></Card>
  const owner = data.role === 'OWNER'
  const trial = c.plan === 'TRIAL'
  const day = (v: string | null) => (v ? dayText(v, locale) : '')
  const yen = (n: number) => t('contract.yen', { amount: new Intl.NumberFormat(locale).format(n) })
  const fee = (data.annual as { fee_yen?: number | null } | null)?.fee_yen ?? null
  const apply = async () => {
    setBusy(true)
    setApplyError(false)
    try {
      await apiFetch('/api/support/coordinator/contract', { method: 'POST', json: { face: face.key } })
      await reload()
    } catch {
      setApplyError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Card tone="support" className="flex flex-col gap-3 p-4">
        <span className="text-t16 font-bold">{t(`plan.${c.plan}`)}</span>
        <Row label={t('contract.period')}>{day(c.startsOn)} 〜 {day(c.endsOn)}</Row>
        {trial ? <Row label={t('contract.feeTrial')}>{t('contract.free')}</Row> : (
          <>
            {fee !== null && <Row label={t('contract.fee')}>{yen(Math.floor((fee * (100 + TAX_PERCENT)) / 100))}</Row>}
            <Row label={t('contract.method')}>{t('contract.methodInvoice')}</Row>
          </>
        )}
        {data.upcoming.map((u) => <span key={u.id} className="text-t13_5 font-bold text-leaf-ink">{t('contract.upcoming', { plan: t(`plan.${u.plan}`), from: day(u.startsOn), to: day(u.endsOn) })}</span>)}
        <Lead>{t('contract.endNote')}</Lead>
        {data.upcoming.length === 0 && !data.requested && <Lead>{trial ? t('contract.trialNext') : t('contract.annualNext')}</Lead>}
        {data.requested ? <span className="rounded-tool bg-leaf-soft px-3 py-2 text-t13 font-bold leading-[1.7] text-leaf-ink">{t('contract.requested')}</span>
          : trial && owner && data.upcoming.length === 0 && <Button tone="support" variant="night" disabled={busy} onClick={() => void apply()}>{t('contract.applyAnnual')}</Button>}
        {applyError && <ErrorNote>{t('apply.failed')}</ErrorNote>}
      </Card>
      {(!trial || data.invoices.length > 0) && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('contract.invoices')}</SectionLabel>
          <Card tone="support" className="flex flex-col px-4 py-1">
            {data.invoices.length === 0 && <span className="py-3 text-t13 text-mist">{t('contract.invoicesNone')}</span>}
            {data.invoices.map((i) => (
              <span key={i.id} className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-t15 font-bold">{yen(i.amountYen)}</span>
                  <Chip color={i.paidOn ? 'leaf' : 'outline'}>{i.paidOn ? t('contract.paid', { date: day(i.paidOn) }) : t('contract.unpaid')}</Chip>
                </span>
                <span className="text-t12_5 text-ink-soft">{t('contract.invoiceDates', { billed: day(i.billedOn), due: day(i.dueOn) })}</span>
              </span>
            ))}
          </Card>
        </section>
      )}
      <ContactCard face={face.key} contact={c.contact} canEdit={owner} onSaved={reload} />
      <Link href="/contact" className="inline-flex min-h-[44px] items-center self-start px-1 text-t14 font-bold text-night">{t('contract.ask')}</Link>
    </>
  )
}

export default function CoordinatorContractPage() {
  const t = useTranslations('support.coordinator')
  return <CoordinatorPage back="settings" title={t('settings.contract')}>{(face) => <Contract face={face} />}</CoordinatorPage>
}
