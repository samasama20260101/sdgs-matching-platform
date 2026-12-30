'use client'

// コーディネーターの申し込み(#212)。市区町村と中間支援団体だけ。面談の審査はなく、運営が契約を確認すると使えるようになる。
// 今ある団体(管理の人)で申し込むか、新しい団体を登録する。申し込みを閉じているあいだは「準備中」と問い合わせの案内だけを出す
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { NO_SUPPORTER_CONSENT, SUPPORTER_CONSENT_JSON, SupporterConsentChecks, supporterConsentDone } from '@/components/support/SupporterConsent'
import { RequireMe } from '@/components/app/RequireMe'
import { useMunicipalities } from '@/components/app/ProfileFields'
import { useSession } from '@/components/app/SessionProvider'
import { Button, choiceOff, choiceOn, cx, ErrorNote, FieldName, Heading, Lead, SelectField, Spinner, TextField } from '@/components/app/ui'
import { TermsCheck } from '@/components/coordinator/TermsCheck'
import { AreaPicker } from '@/components/support/AreaPicker'
import { BackLink, FormSection } from '@/components/support/formParts'
import { isAreaChoiceComplete, ServiceAreaPicker, useRegions, type AreaChoice } from '@/components/support/ServiceAreaPicker'
import { UnderAge } from '@/components/support/UnderAge'
import { canSupportAtAge } from '@/lib/domain/age'
import { AREA_SUBJECTS } from '@/lib/domain/supportAreas'
import { CONTRACT_PLANS, COORDINATOR_ORG_TYPES, feeWithTax, type ContractPlan, type CoordinatorOrgType } from '@/lib/domain/coordinator'
import { ButtonLink } from '@/components/app/ButtonLink'

type Info = {
  plans: Partial<Record<ContractPlan, { feeYen: number | null; months: number }>>
  organizations: { id: string; name: string; orgType: CoordinatorOrgType; state: 'NONE' | 'REQUESTED' | 'ACTIVE'; trialUsed: boolean }[]
  // 同意してもらう約款
  terms: { version: string; url: string }
}

const NEW = 'new'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function Choice({ on, title, note, disabled = false, onClick }: { on: boolean; title: string; note?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick} className={cx('flex min-h-[52px] disabled:opacity-60 flex-col justify-center gap-1 rounded-tool px-4 py-2 text-left', on ? choiceOn : choiceOff)}>
      <span className="text-body font-bold">{title}</span>
      {note && <span className="text-note leading-[1.6] text-mist">{note}</span>}
    </button>
  )
}

function ApplyForm({ info, reload }: { info: Info; reload: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  const tStart = useTranslations('app.start')
  const locale = useLocale()
  const { refresh } = useSession()
  const [target, setTarget] = useState<string>(info.organizations.find((o) => o.state === 'NONE')?.id ?? info.organizations[0]?.id ?? NEW)
  const existing = info.organizations.find((o) => o.id === target) ?? null
  const [newType, setNewType] = useState<CoordinatorOrgType>('MUNICIPALITY')
  const orgType = existing?.orgType ?? newType
  const [name, setName] = useState('')
  const [prefecture, setPrefecture] = useState('')
  const [city, setCity] = useState('')
  const [areas, setAreas] = useState<AreaChoice>({ nationwide: null, regionCodes: [] })
  const [issueAreas, setIssueAreas] = useState<string[]>([])
  const [wantedPlan, setPlan] = useState<ContractPlan>('TRIAL')
  // お試しは 1 つの団体に 1 回
  const trialUsed = existing?.trialUsed === true
  const plan: ContractPlan = trialUsed ? 'ANNUAL' : wantedPlan
  const [contact, setContact] = useState({ department: '', name: '', email: '' })
  const [consent, setConsent] = useState(NO_SUPPORTER_CONSENT)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const regions = useRegions('JP')
  // 政令市の区は自治体でないので出さない(市を選ぶと、区の相談も入る)
  const cities = useMunicipalities('JP', prefecture).filter((m) => m.kind !== 'WARD')

  const { formRef, showErrors, showFirstError } = useFormErrors()

  if (done) {
    return (
      <section className="flex flex-col items-start gap-4 border-t border-line pt-6">
        <Heading level={2}>{t('apply.doneTitle')}</Heading>
        <Lead>{t('apply.doneBody')}</Lead>
        <ButtonLink href="/support" variant="night">{t('apply.toHome')}</ButtonLink>
      </section>
    )
  }
  const municipality = orgType === 'MUNICIPALITY'
  // 送る前に直してもらう所
  const wrong = {
    name: !existing && !name.trim(),
    prefecture: municipality && !prefecture,
    city: municipality && prefecture !== '' && !city,
    areas: !municipality && !isAreaChoiceComplete(areas),
    department: !contact.department.trim(),
    person: !contact.name.trim(),
    email: !EMAIL.test(contact.email.trim()),
    consent: !supporterConsentDone(consent),
    agreed: !agreed,
  }
  const submit = async () => {
    if (Object.values(wrong).some(Boolean)) {
      setError(null)
      showFirstError()
      return
    }
    setBusy(true)
    setError(null)
    const nationwide = !municipality && areas.nationwide === true
    try {
      await apiFetch('/api/coordinator/application', {
        method: 'POST',
        json: {
          organizationId: existing?.id ?? null,
          newOrganization: existing ? null : { name, orgType },
          assignment: { nationwide, regionCodes: municipality || nationwide ? [] : areas.regionCodes, municipalityCode: municipality ? city : null, issueAreas: municipality ? [] : issueAreas },
          plan,
          contact,
          termsVersion: info.terms.version,
          ...SUPPORTER_CONSENT_JSON,
        },
      })
      setDone(true)
      await refresh()
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(code === 'ALREADY_REQUESTED' ? t('apply.already') : code === 'ALREADY_ACTIVE' ? t('apply.active') : code === 'TRIAL_USED' ? t('apply.trialUsed') : code === 'TERMS_CHANGED' ? t('terms.changed') : t('apply.failed'))
      if (code === 'TERMS_CHANGED') setAgreed(false)
      if (code === 'ALREADY_REQUESTED' || code === 'TRIAL_USED' || code === 'TERMS_CHANGED') void reload()
      // 書いているあいだに申し込みを閉じた。読み直して「準備中」を出す
      if (code === 'APPLICATIONS_CLOSED') void refresh()
    } finally {
      setBusy(false)
    }
  }
  const trial = info.plans.TRIAL
  const annual = info.plans.ANNUAL
  const planNote: Record<ContractPlan, string> = {
    TRIAL: trialUsed ? t('apply.trialUsed') : t('apply.trialNote', { months: trial?.months ?? 6 }),
    ANNUAL: annual?.feeYen ? t('apply.annualNote', { amount: new Intl.NumberFormat(locale).format(feeWithTax(annual.feeYen)) }) : t('apply.annualNoteNoFee'),
  }
  const blocked = existing && existing.state !== 'NONE' ? existing.state : null
  return (
    <div ref={formRef} className="flex flex-col gap-8">
      {info.organizations.length > 0 && (
        <SelectField label={t('apply.org')} value={target} onChange={(e) => { setTarget(e.target.value); setError(null) }}>
          {info.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          <option value={NEW}>{t('apply.newOrg')}</option>
        </SelectField>
      )}
      {blocked ? <Lead>{blocked === 'ACTIVE' ? t('apply.active') : t('apply.already')}</Lead> : (
        <>
          <FormSection className="gap-6">
            {!existing && (
              <>
                <div className="flex flex-col gap-2">
                  <FieldName>{t('apply.kind')}</FieldName>
                  <div role="radiogroup" aria-label={t('apply.kind')} className="grid grid-cols-2 gap-4">
                    {COORDINATOR_ORG_TYPES.map((k) => <Choice key={k} on={newType === k} title={t(`apply.kind${k}`)} onClick={() => setNewType(k)} />)}
                  </div>
                </div>
                <TextField label={t('apply.name')} error={showErrors && wrong.name ? t('apply.requiredName') : null} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </>
            )}
            {municipality ? (
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="p-0 pb-2 text-body font-bold">{t('apply.municipality')}</legend>
                <div className="grid grid-cols-2 gap-4">
                  <SelectField hideLabel label={t('apply.prefecture')} error={showErrors && wrong.prefecture ? t('apply.requiredMunicipality') : null} value={prefecture} onChange={(e) => { setPrefecture(e.target.value); setCity('') }}>
                    <option value="">{t('apply.prefecture')}</option>
                    {(regions ?? []).map((r) => <option key={r.code} value={r.code}>{locale === 'ja' ? r.name_local : r.name_en}</option>)}
                  </SelectField>
                  <SelectField hideLabel label={t('apply.city')} error={showErrors && wrong.city ? t('apply.requiredMunicipality') : null} value={city} disabled={cities.length === 0} onChange={(e) => setCity(e.target.value)}>
                    <option value="">{t('apply.city')}</option>
                    {cities.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                  </SelectField>
                </div>
              </fieldset>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  <FieldName>{t('apply.region')}</FieldName>
                  <ServiceAreaPicker country="JP" value={areas} onChange={setAreas} label={t('apply.region')} error={showErrors && wrong.areas ? t('settings.assignmentRequired') : null} />
                </div>
                <div className="flex flex-col gap-2">
                  <FieldName>{t('apply.issues')}</FieldName>
                  <AreaPicker subjects={AREA_SUBJECTS} value={issueAreas} onChange={setIssueAreas} />
                </div>
              </>
            )}
          </FormSection>
          {/* 市区町村のほかは、上が社会課題の並びの線で終わる */}
          <FormSection line={municipality} label={t('apply.plan')}>
            <div role="radiogroup" aria-label={t('apply.plan')} className="flex flex-col gap-2">
              {CONTRACT_PLANS.map((p) => <Choice key={p} on={plan === p} title={t(`plan.${p}`)} note={planNote[p]} disabled={p === 'TRIAL' && trialUsed} onClick={() => setPlan(p)} />)}
            </div>
          </FormSection>
          <FormSection label={t('apply.contact')}>
            <TextField label={t('contract.department')} error={showErrors && wrong.department ? t('apply.requiredDepartment') : null} value={contact.department} maxLength={100} onChange={(e) => setContact({ ...contact, department: e.target.value })} />
            <TextField label={t('contract.person')} error={showErrors && wrong.person ? t('apply.requiredPerson') : null} value={contact.name} maxLength={100} autoComplete="name" onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            <TextField label={t('contract.email')} error={showErrors && wrong.email ? tStart('emailInvalid') : null} hint={t('contract.emailNote')} type="email" autoComplete="email" value={contact.email} maxLength={254} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
          </FormSection>
          <FormSection className="gap-2">
            <SupporterConsentChecks value={consent} onChange={setConsent} error={showErrors && wrong.consent ? t('apply.requiredTerms') : null} />
            <ButtonLink href="/supporter-terms" target="_blank" variant="quiet" className="self-start">{t('apply.termsLink')}</ButtonLink>
            <TermsCheck url={info.terms.url} checked={agreed} onChange={setAgreed} error={showErrors && wrong.agreed ? t('terms.required') : null} />
          </FormSection>
          <ErrorNote>{error}</ErrorNote>
          <Button tone="support" variant="night" disabled={busy} onClick={() => void submit()}>{t('apply.submit')}</Button>
        </>
      )}
      <ButtonLink href="/support/join" variant="quiet" className="self-start text-left">{t('apply.prefectureStaff')}</ButtonLink>
    </div>
  )
}

function Apply() {
  const t = useTranslations('support.coordinator')
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<Info>('/api/coordinator/application'), []))
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  return <ApplyForm info={data} reload={reload} />
}

export default function CoordinatorApplyPage() {
  const t = useTranslations('support.coordinator')
  return (
    <RequireMe>
      {(me) => (
        <AppFrame tone="support">
          <BackLink href="/support/join">{t('apply.back')}</BackLink>
          {me.coordinatorApplicationsOpen ? (
            <>
              <div className="flex flex-col gap-2">
                <Heading className="text-balance [word-break:auto-phrase]">{t('apply.title')}</Heading>
                <Lead>{t('apply.lead')}</Lead>
              </div>
              {canSupportAtAge(me.person.age) ? <Apply /> : <UnderAge />}
            </>
          ) : (
            <div className="flex flex-col items-start gap-4">
              <Heading className="text-balance [word-break:auto-phrase]">{t('apply.closedTitle')}</Heading>
              <Lead>{t('apply.closedBody')}</Lead>
              <ButtonLink href="/contact" variant="night">{t('apply.closedContact')}</ButtonLink>
            </div>
          )}
        </AppFrame>
      )}
    </RequireMe>
  )
}
