'use client'

// 手伝いの募集(#242)の、募集する団体の側で使う部品: 枠・募集を出す/編集する入力。
// 値の決まりは src/lib/domain/recruitment.ts(API と同じ物)
import { useId, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ApiError } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { AppFrame } from '@/components/app/AppShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { RequireMe } from '@/components/app/RequireMe'
import { Button, ErrorNote, FieldError, Heading, SelectField, TextArea, TextField } from '@/components/app/ui'
import { BackLink, Check, Choices } from '@/components/support/formParts'
import { useRegions } from '@/components/support/ServiceAreaPicker'
import { todayInTokyo } from '@/lib/domain/age'
import { addDays, parseRecruitment, RECRUITMENT_BODY_MAX, RECRUITMENT_DAYS_AHEAD, RECRUITMENT_PAYMENT_MAX, RECRUITMENT_PLACE_MAX, RECRUITMENT_TITLE_MAX, type RecruitmentField, type RecruitmentInput } from '@/lib/domain/recruitment'

export const teamApi = (organizationId: string, rest = '') => `/api/support/orgs/${organizationId}/recruitments${rest}`
export const teamPage = (organizationId: string, rest = '') => `/support/org/${organizationId}/recruitments${rest}`

// 手伝いの募集の画面の枠。入口を閉じているあいだ(recruitmentsOpen.ts)は、URL を直接開いても、中身を読みにいかずに「準備中」と出す
export function RecruitmentGate({ children }: { children: ReactNode }) {
  const t = useTranslations('support.recruit.notOpen')
  return (
    <RequireMe>
      {(me) => (
        <AppFrame tone="support">
          {me.recruitmentsOpen ? children : (
            <div className="flex flex-col items-start gap-6">
              <Heading className="text-balance [word-break:auto-phrase]">{t('title')}</Heading>
              <ButtonLink href="/support" variant="outline">{t('back')}</ButtonLink>
            </div>
          )}
        </AppFrame>
      )}
    </RequireMe>
  )
}

export function TeamPage({ back, title, children }: { back: { href: string; text: string }; title?: string; children: ReactNode }) {
  return <RecruitmentGate><div className="flex flex-col gap-2"><BackLink href={back.href}>{back.text}</BackLink>{title && <Heading>{title}</Heading>}</div>{children}</RecruitmentGate>
}

const CODES = ['HAS_APPLICANTS', 'BELOW_CONFIRMED', 'FINISHED', 'NOT_LISTED', 'POST_LIMIT', 'CHANGED', 'TEAM_FULL', 'OWN_MEMBER', 'OWN_APPLICATION'] as const
// API の断りの印を、団体の側の文にする
export function useTeamError(): (e: unknown) => string {
  const t = useTranslations('support.recruit')
  return (e) => {
    const code = e instanceof ApiError ? ({ RATE_LIMIT: 'POST_LIMIT', FULL: 'TEAM_FULL', OWN_ORGANIZATION: 'OWN_MEMBER' } as Record<string, string>)[e.code ?? ''] ?? e.code : undefined
    const known = CODES.find((c) => c === code)
    return known ? t(`errors.${known}`) : t('saveFailed')
  }
}

type Draft = Omit<RecruitmentInput, 'capacity' | 'insurance' | 'payment' | 'regionCode' | 'place' | 'startsAt' | 'endsAt'> & { capacity: string; insurance: RecruitmentInput['insurance'] | null; paid: 'NO' | 'YES' | null; payment: string; regionCode: string; place: string; startsAt: string; endsAt: string }
const EMPTY: Draft = { title: '', body: '', dateKind: 'DAY', heldOn: '', startsAt: '', endsAt: '', capacity: '', applyBy: '', regionCode: '', place: '', remoteOk: false, paid: null, payment: '', insurance: null }

// saved: 編集するときの今の中身。locked: 応募した人がいるので、人数と締め切りの欄だけを出す
export function RecruitmentForm({ saved, locked = false, regionCode = '', submitText, onSubmit }: { saved?: RecruitmentInput; locked?: boolean; regionCode?: string; submitText: string; onSubmit: (input: RecruitmentInput) => Promise<void> }) {
  const t = useTranslations('support.recruit')
  const locale = useLocale()
  const teamError = useTeamError()
  const regions = useRegions('JP')
  const [draft, setDraft] = useState<Draft>(() => saved
    ? { ...saved, startsAt: saved.startsAt ?? '', endsAt: saved.endsAt ?? '', capacity: String(saved.capacity), regionCode: saved.regionCode ?? '', place: saved.place ?? '', paid: saved.payment === null ? 'NO' : 'YES', payment: saved.payment ?? '' }
    : { ...EMPTY, regionCode })
  const [wrong, setWrong] = useState<RecruitmentField[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { formRef, showFirstError } = useFormErrors<HTMLFormElement>()
  const paymentErrorId = useId()
  const insuranceErrorId = useId()
  const today = todayInTokyo()
  const lastDay = addDays(today, RECRUITMENT_DAYS_AHEAD)
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))
  const errorOf = (field: RecruitmentField) => (wrong?.includes(field) ? t(`wrong.${field}`) : null)
  const submit = async () => {
    const { paid, ...rest } = draft
    const parsed = parseRecruitment({ ...rest, capacity: /^\d+$/.test(draft.capacity) ? Number(draft.capacity) : null, payment: paid === null ? undefined : paid === 'NO' ? null : draft.payment }, today, saved)
    setWrong(parsed.ok ? null : parsed.fields)
    setError(parsed.ok ? null : t('wrongSome'))
    if (!parsed.ok) return showFirstError()
    setBusy(true)
    try {
      await onSubmit(parsed.value)
    } catch (e) {
      setError(teamError(e))
      setBusy(false)
    }
  }
  return (
    <form ref={formRef} noValidate className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      {!locked && (
        <>
          <TextField label={t('field.title')} value={draft.title} maxLength={RECRUITMENT_TITLE_MAX} error={errorOf('title')} onChange={(e) => set({ title: e.target.value })} />
          <Choices bold name="dateKind" legend={t('field.when')} value={draft.dateKind} onChange={(dateKind) => set({ dateKind })} options={[{ key: 'DAY', text: t('kind.DAY') }, { key: 'UNTIL', text: t('kind.UNTIL') }]} />
          <div className="grid grid-cols-2 gap-4">
            <TextField className="col-span-2" label={draft.dateKind === 'DAY' ? t('field.heldOn') : t('field.heldUntil')} type="date" min={today} max={lastDay} value={draft.heldOn} error={errorOf('heldOn')} onChange={(e) => set({ heldOn: e.target.value })} />
            {draft.dateKind === 'DAY' && (
              <>
                <TextField label={t('field.startsAt')} type="time" value={draft.startsAt} error={errorOf('time')} onChange={(e) => set({ startsAt: e.target.value })} />
                <TextField label={t('field.endsAt')} type="time" value={draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
              </>
            )}
          </div>
        </>
      )}
      <TextField short label={t('field.capacity')} hint={t('capacityHint')} inputMode="numeric" value={draft.capacity} maxLength={3} error={errorOf('capacity')} onChange={(e) => set({ capacity: e.target.value.replace(/[^0-9]/g, '') })} />
      <TextField label={t('field.applyBy')} type="date" min={today} max={draft.heldOn || lastDay} value={draft.applyBy} error={errorOf('applyBy')} onChange={(e) => set({ applyBy: e.target.value })} />
      {!locked && (
        <>
          <div className="flex flex-col gap-2">
            <Check checked={draft.remoteOk} onChange={(remoteOk) => set({ remoteOk })}>{t('field.remoteOk')}</Check>
            <SelectField label={t('field.region')} error={errorOf('regionCode')} hint={draft.remoteOk ? t('optional') : undefined} value={draft.regionCode} onChange={(e) => set({ regionCode: e.target.value })}>
              <option value="">{t('choose')}</option>
              {(regions ?? []).map((r) => <option key={r.code} value={r.code}>{locale === 'ja' ? r.name_local : r.name_en}</option>)}
            </SelectField>
          </div>
          <TextField label={t('field.place')} hint={draft.remoteOk ? t('optional') : undefined} value={draft.place} maxLength={RECRUITMENT_PLACE_MAX} error={errorOf('place')} onChange={(e) => set({ place: e.target.value })} />
          <TextArea label={t('field.body')} value={draft.body} maxLength={RECRUITMENT_BODY_MAX} error={errorOf('body')} onChange={(e) => set({ body: e.target.value })} />
          <div className="flex flex-col gap-2">
            <Choices bold name="paid" legend={t('field.payment')} errorId={errorOf('payment') ? paymentErrorId : undefined} value={draft.paid} onChange={(paid) => set({ paid })} options={[{ key: 'NO', text: t('noPayment') }, { key: 'YES', text: t('paid') }]} />
            {draft.paid === 'YES' && <TextField label={t('field.paymentDetail')} value={draft.payment} maxLength={RECRUITMENT_PAYMENT_MAX} onChange={(e) => set({ payment: e.target.value })} />}
            <FieldError id={paymentErrorId}>{errorOf('payment')}</FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <Choices bold name="insurance" legend={t('field.insuranceForm')} errorId={errorOf('insurance') ? insuranceErrorId : undefined} value={draft.insurance} onChange={(insurance) => set({ insurance })} options={[{ key: 'COVERED', text: t('insurance.COVERED') }, { key: 'NONE', text: t('insurance.NONE') }]} />
            <FieldError id={insuranceErrorId}>{errorOf('insurance')}</FieldError>
          </div>
        </>
      )}
      {!saved && <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('lockLater')}</p>}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" disabled={busy}>{submitText}</Button>
    </form>
  )
}
