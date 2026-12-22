'use client'

// コーディネーターの申し込み(#212)。市区町村と中間支援団体だけ。面談の審査はなく、運営が契約を確認すると使えるようになる。
// 今ある団体(管理の人)で申し込むか、新しい団体を登録する
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useMunicipalities } from '@/components/app/ProfileFields'
import { useSession } from '@/components/app/SessionProvider'
import { Button, Card, choiceOff, choiceOn, cx, ErrorNote, Heading, Lead, Spinner, TextField } from '@/components/app/ui'
import { SelectField } from '@/components/coordinator/parts'
import { AreaPicker } from '@/components/support/AreaPicker'
import { isAreaChoiceComplete, ServiceAreaPicker, useRegions, type AreaChoice } from '@/components/support/ServiceAreaPicker'
import { canSupportAtAge } from '@/lib/domain/age'
import { AREA_SUBJECTS } from '@/lib/domain/supportAreas'
import { CONTRACT_PLANS, COORDINATOR_ORG_TYPES, type ContractPlan, type CoordinatorOrgType } from '@/lib/domain/coordinator'

type Info = {
  plans: Partial<Record<ContractPlan, { feeYen: number | null; months: number }>>
  organizations: { id: string; name: string; orgType: CoordinatorOrgType; state: 'NONE' | 'REQUESTED' | 'ACTIVE' }[]
}

const NEW = 'new'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function Choice({ on, title, note, onClick }: { on: boolean; title: string; note?: string; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} className={cx('flex min-h-[52px] flex-col justify-center gap-0.5 rounded-tool px-3.5 py-2.5 text-left', on ? choiceOn : choiceOff)}>
      <span className="text-t14_5 font-bold">{title}</span>
      {note && <span className="text-t12_5 leading-[1.6]">{note}</span>}
    </button>
  )
}

function ApplyForm({ info, reload }: { info: Info; reload: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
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
  const [plan, setPlan] = useState<ContractPlan>('TRIAL')
  const [contact, setContact] = useState({ department: '', name: '', email: '' })
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const regions = useRegions('JP')
  // 政令市の区は自治体でないので出さない(市を選ぶと、区の相談も入る)
  const cities = useMunicipalities('JP', prefecture).filter((m) => m.kind !== 'WARD')

  if (done) {
    return (
      <Card tone="support" className="flex flex-col gap-2 p-5">
        <span className="text-t16 font-bold">{t('apply.doneTitle')}</span>
        <Lead>{t('apply.doneBody')}</Lead>
        <Link href="/support" className="text-t14 font-bold text-night">{t('apply.toHome')}</Link>
      </Card>
    )
  }
  const municipality = orgType === 'MUNICIPALITY'
  const submit = async () => {
    const problem = !existing && !name.trim() ? t('apply.requiredName')
      : municipality && !city ? t('apply.requiredMunicipality')
        : !municipality && !isAreaChoiceComplete(areas) ? t('settings.assignmentRequired')
          : !contact.department.trim() || !contact.name.trim() || !EMAIL.test(contact.email.trim()) ? t('apply.requiredContact')
            : !agreed ? t('apply.requiredTerms') : null
    if (problem) return setError(problem)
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
          acceptSupporterTerms: true,
        },
      })
      setDone(true)
      await refresh()
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(code === 'ALREADY_REQUESTED' ? t('apply.already') : code === 'ALREADY_ACTIVE' ? t('apply.active') : t('apply.failed'))
      if (code === 'ALREADY_REQUESTED') void reload()
    } finally {
      setBusy(false)
    }
  }
  const trial = info.plans.TRIAL
  const annual = info.plans.ANNUAL
  const planNote: Record<ContractPlan, string> = {
    TRIAL: t('apply.trialNote', { months: trial?.months ?? 6 }),
    ANNUAL: annual?.feeYen ? t('apply.annualNote', { amount: new Intl.NumberFormat(locale).format(annual.feeYen) }) : t('apply.annualNoteNoFee'),
  }
  const blocked = existing && existing.state !== 'NONE' ? existing.state : null
  return (
    <div className="flex flex-col gap-4">
      {info.organizations.length > 0 && (
        <Card tone="support" className="p-4">
          <SelectField label={t('apply.org')} value={target} onChange={(e) => { setTarget(e.target.value); setError(null) }}>
            {info.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            <option value={NEW}>{t('apply.newOrg')}</option>
          </SelectField>
        </Card>
      )}
      {blocked ? <Card tone="support" className="p-4"><Lead>{blocked === 'ACTIVE' ? t('apply.active') : t('apply.already')}</Lead></Card> : (
        <>
          <Card tone="support" className="flex flex-col gap-4 p-4">
            {!existing && (
              <>
                <div className="flex flex-col gap-1.5">
                  <span className="text-t13 font-bold">{t('apply.kind')}</span>
                  <div role="radiogroup" aria-label={t('apply.kind')} className="grid grid-cols-2 gap-2">
                    {COORDINATOR_ORG_TYPES.map((k) => <Choice key={k} on={newType === k} title={t(`apply.kind${k}`)} onClick={() => setNewType(k)} />)}
                  </div>
                </div>
                <TextField label={t('apply.name')} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </>
            )}
            {municipality ? (
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="p-0 pb-1.5 text-t13 font-bold">{t('apply.municipality')}</legend>
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label={t('apply.prefecture')} value={prefecture} onChange={(e) => { setPrefecture(e.target.value); setCity('') }} className="min-h-[48px] w-full rounded-tool border-[1.5px] border-line-strong bg-paper px-3 text-t16 text-ink">
                    <option value="">{t('apply.prefecture')}</option>
                    {(regions ?? []).map((r) => <option key={r.code} value={r.code}>{locale === 'ja' ? r.name_local : r.name_en}</option>)}
                  </select>
                  <select aria-label={t('apply.city')} value={city} disabled={cities.length === 0} onChange={(e) => setCity(e.target.value)} className="min-h-[48px] w-full rounded-tool border-[1.5px] border-line-strong bg-paper px-3 text-t16 text-ink disabled:text-mist">
                    <option value="">{t('apply.city')}</option>
                    {cities.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                  </select>
                </div>
              </fieldset>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  <span className="text-t13 font-bold">{t('apply.region')}</span>
                  <ServiceAreaPicker country="JP" value={areas} onChange={setAreas} label={t('apply.region')} />
                </div>
                <div className="flex flex-col gap-2">
                  <span className="text-t13 font-bold">{t('apply.issues')}</span>
                  <AreaPicker subjects={AREA_SUBJECTS} value={issueAreas} onChange={setIssueAreas} />
                </div>
              </>
            )}
          </Card>
          <Card tone="support" className="flex flex-col gap-1.5 p-4">
            <span className="text-t13 font-bold">{t('apply.plan')}</span>
            <div role="radiogroup" aria-label={t('apply.plan')} className="flex flex-col gap-2">
              {CONTRACT_PLANS.map((p) => <Choice key={p} on={plan === p} title={t(`plan.${p}`)} note={planNote[p]} onClick={() => setPlan(p)} />)}
            </div>
          </Card>
          <Card tone="support" className="flex flex-col gap-4 p-4">
            <span className="text-t14_5 font-bold">{t('apply.contact')}</span>
            <TextField label={t('contract.department')} value={contact.department} maxLength={100} onChange={(e) => setContact({ ...contact, department: e.target.value })} />
            <TextField label={t('contract.person')} value={contact.name} maxLength={100} autoComplete="name" onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            <TextField label={t('contract.email')} hint={t('contract.emailNote')} type="email" autoComplete="email" value={contact.email} maxLength={254} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
          </Card>
          <Card tone="support" className="flex flex-col gap-2 p-4">
            <label className="flex min-h-[44px] items-center gap-3 text-t14 font-bold">
              <input type="checkbox" className="h-5 w-5 accent-night" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />{t('apply.terms')}
            </label>
            <Link href="/terms" target="_blank" className="text-t13 font-bold text-night">{t('apply.termsLink')}</Link>
          </Card>
          <ErrorNote>{error}</ErrorNote>
          <Button tone="support" variant="night" disabled={busy} onClick={() => void submit()}>{t('apply.submit')}</Button>
        </>
      )}
      <Link href="/support/join" className="px-1 text-t13 font-bold text-night">{t('apply.prefectureStaff')}</Link>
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
  const tJoin = useTranslations('support.join')
  return (
    <RequireMe>
      {(me) => (
        <AppFrame tone="support">
          <Link href="/support/join" className="inline-flex min-h-[44px] items-center gap-1 self-start px-1 text-t13_5 font-bold text-night no-underline"><span aria-hidden>‹</span>{t('apply.back')}</Link>
          <Heading level={2} className="px-1">{t('apply.title')}</Heading>
          <Lead className="px-1">{t('apply.lead')}</Lead>
          {canSupportAtAge(me.person.age) ? <Apply /> : (
            <Card tone="support" className="flex flex-col gap-2 p-4">
              <span className="text-t15 font-bold">{tJoin('underAgeTitle')}</span>
              <Lead>{tJoin('underAgeBody')}</Lead>
              <Link href="/me" className="text-t13_5 font-bold text-night">{tJoin('underAgeFix')}</Link>
            </Card>
          )}
        </AppFrame>
      )}
    </RequireMe>
  )
}
