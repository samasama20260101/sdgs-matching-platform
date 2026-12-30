'use client'

// コーディネーターの「契約と支払い」(#212): いまの契約・次の契約・本契約の申し込み・請求と入金・契約の窓口。
// 支払いは請求書による振込だけで、アプリの中では受け取らない
import { useCallback, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Button, Chip, ErrorNote, Heading, Lead, Rows, Spinner, TextField } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { TermsCheck } from '@/components/coordinator/TermsCheck'
import { dayText } from '@/components/coordinator/parts'
import { FormSection } from '@/components/support/formParts'
import type { FaceOption } from '@/components/support/useFace'
import type { CoordinatorSettings } from '@/lib/server/coordinatorSettings'
import { ButtonLink } from '@/components/app/ButtonLink'
import { feeWithTax } from '@/lib/domain/coordinator'

type Contact = { department: string; name: string; email: string }

function ContactSection({ face, contact, canEdit, onSaved }: { face: string; contact: Contact; canEdit: boolean; onSaved: () => Promise<void> }) {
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
    <FormSection line={false} label={t('contract.contact')}>
      {draft ? (
        <>
          <TextField label={t('contract.department')} value={draft.department} maxLength={100} onChange={(e) => setDraft({ ...draft, department: e.target.value })} />
          <TextField label={t('contract.person')} value={draft.name} maxLength={100} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <TextField label={t('contract.email')} hint={t('contract.emailNote')} type="email" value={draft.email} maxLength={254} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
          <ErrorNote>{error}</ErrorNote>
          <div className="grid grid-cols-2 gap-4">
            <Button tone="support" variant="outline" disabled={busy} onClick={() => { setDraft(null); setError(null) }}>{t('cancel')}</Button>
            <Button tone="support" variant="night" disabled={busy} onClick={() => void save()}>{t('save')}</Button>
          </div>
        </>
      ) : (
        <>
          <Rows>
            <Row label={t('contract.department')}>{contact.department}</Row>
            <Row label={t('contract.person')}>{contact.name}</Row>
            <Row label={t('contract.email')}><span className="[overflow-wrap:anywhere]">{contact.email}</span></Row>
          </Rows>
          {canEdit && <Button tone="support" variant="outline" className="self-start" onClick={() => setDraft({ ...contact })}>{t('edit')}</Button>}
        </>
      )}
    </FormSection>
  )
}

// 名前と値の 1 行(Rows の中に置く)
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <li className="flex items-baseline justify-between gap-6 py-4"><span className="shrink-0 text-mist">{label}</span><span className="min-w-0 text-right">{children}</span></li>
}

function Contract({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<CoordinatorSettings>(`/api/support/coordinator/settings?face=${encodeURIComponent(face.key)}`), [face.key]))
  const [busy, setBusy] = useState(false)
  const [agreed, setAgreed] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  const c = data.contract
  if (!c) return <Lead>{t('notAvailable')}</Lead>
  const owner = data.role === 'OWNER'
  const trial = c.plan === 'TRIAL'
  const day = (v: string | null) => (v ? dayText(v, locale) : '')
  const yen = (n: number) => t('contract.yen', { amount: new Intl.NumberFormat(locale).format(n) })
  const fee = (data.annual as { fee_yen?: number | null } | null)?.fee_yen ?? null
  // 約款が決まっていないあいだは、本契約の申し込みを受けない(契約の問い合わせを案内する)
  const canApply = trial && data.terms !== null
  const apply = async () => {
    if (!data.terms) return
    if (!agreed) return setApplyError(t('terms.required'))
    setBusy(true)
    setApplyError(null)
    try {
      await apiFetch('/api/support/coordinator/contract', { method: 'POST', json: { face: face.key, termsVersion: data.terms.version } })
      await reload()
    } catch (e) {
      const changed = e instanceof ApiError && e.code === 'TERMS_CHANGED'
      setApplyError(changed ? t('terms.changed') : t('apply.failed'))
      if (changed) {
        setAgreed(false)
        await reload()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <Heading level={2}>{t(`plan.${c.plan}`)}</Heading>
        <Rows>
          <Row label={t('contract.period')}>{day(c.startsOn)} 〜 {day(c.endsOn)}</Row>
          {trial ? <Row label={t('contract.feeTrial')}>{t('contract.free')}</Row> : (
            <>
              {fee !== null && <Row label={t('contract.fee')}>{yen(feeWithTax(fee))}</Row>}
              <Row label={t('contract.method')}>{t('contract.methodInvoice')}</Row>
            </>
          )}
        </Rows>
        {data.upcoming.map((u) => <span key={u.id} className="text-body leading-[1.7] text-leaf-ink">{t('contract.upcoming', { plan: t(`plan.${u.plan}`), from: day(u.startsOn), to: day(u.endsOn) })}</span>)}
        <Lead>{t('contract.endNote')}</Lead>
        {data.upcoming.length === 0 && !data.requested && <Lead>{canApply ? t('contract.trialNext') : t('contract.annualNext')}</Lead>}
        {data.requested ? <span className="text-body leading-[1.7] text-leaf-ink">{t('contract.requested')}</span>
          : canApply && owner && data.upcoming.length === 0 && (
            <>
              <TermsCheck url={data.terms!.url} checked={agreed} onChange={setAgreed} />
              <Button tone="support" variant="night" disabled={busy} onClick={() => void apply()}>{t('contract.applyAnnual')}</Button>
            </>
          )}
        <ErrorNote>{applyError}</ErrorNote>
      </section>
      {(!trial || data.invoices.length > 0) && (
        <FormSection line={false} label={t('contract.invoices')}>
          {data.invoices.length === 0 ? <span className="text-body text-mist">{t('contract.invoicesNone')}</span> : (
            <Rows>
              {data.invoices.map((i) => (
                <li key={i.id} className="flex flex-col gap-1 py-4">
                  <span className="flex items-baseline justify-between gap-4">
                    <span className="text-lead">{yen(i.amountYen)}</span>
                    <Chip color={i.paidOn ? 'leaf' : 'outline'} className="shrink-0">{i.paidOn ? t('contract.paid', { date: day(i.paidOn) }) : t('contract.unpaid')}</Chip>
                  </span>
                  <span className="text-note text-mist">{t('contract.invoiceDates', { billed: day(i.billedOn), due: day(i.dueOn) })}</span>
                </li>
              ))}
            </Rows>
          )}
        </FormSection>
      )}
      <ContactSection face={face.key} contact={c.contact} canEdit={owner} onSaved={reload} />
      <ButtonLink href="/contact" variant="quiet" className="self-start">{t('contract.ask')}</ButtonLink>
    </div>
  )
}

export default function CoordinatorContractPage() {
  const t = useTranslations('support.coordinator')
  return <CoordinatorPage back="settings" title={t('settings.contract')}>{(face) => <Contract face={face} />}</CoordinatorPage>
}
