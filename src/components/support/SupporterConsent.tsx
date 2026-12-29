'use client'

// 支え手向け利用規約への同意(前文: 支える側に登録するとき・支援団体に招かれて加わるとき・規約が変わったあとに初めて支える側を開いたとき)。
// 18歳以上で、住んでいる国の成人の年齢に達していることは、同意と分けて本人に申告してもらう
import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { useSession } from '@/components/app/SessionProvider'
import { CheckRow, Button, Disclosure, ErrorNote, FieldError, Heading, Lead, Screen } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { FormSection } from './formParts'
import { StopPublication } from './RecordPublication'
import { MyApplicationsLink, StopShowing } from './StopShowing'

// 要点のうち、相談の内容を漏らさないこと(purpose)は開かなくても見せ、ほかは開いた先に置く。
// 年齢の決まりは、下の申告の欄と同じことなので要点に入れない
const MORE_POINTS = ['sensitive', 'realName', 'records', 'stop'] as const

export type SupporterConsentChoice = { agreed: boolean; adult: boolean }
export const NO_SUPPORTER_CONSENT: SupporterConsentChoice = { agreed: false, adult: false }
export const supporterConsentDone = (v: SupporterConsentChoice) => v.agreed && v.adult
// API に送る形(src/lib/validation/person.ts の supporterConsentShape)
export const SUPPORTER_CONSENT_JSON = { acceptSupporterTerms: true, declareAdult: true } as const

type FieldsProps = { value: SupporterConsentChoice; onChange: (v: SupporterConsentChoice) => void; error?: string | null }

// error: 印が足りないまま進もうとしたときの文。付いていない欄だけを誤りにする
export function SupporterConsentChecks({ value, onChange, error = null }: FieldsProps) {
  const t = useTranslations('support.terms')
  const errorId = useId()
  return (
    <div className="flex flex-col gap-2">
      <CheckRow checked={value.adult} onChange={(adult) => onChange({ ...value, adult })} errorId={error && !value.adult ? errorId : undefined}>{t('adult')}</CheckRow>
      <CheckRow checked={value.agreed} onChange={(agreed) => onChange({ ...value, agreed })} errorId={error && !value.agreed ? errorId : undefined}>{t('agree')}</CheckRow>
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  )
}

// open: 規約が変わったあとの画面。要点を最初から開いて出す
export function SupporterConsentFields({ value, onChange, error, open = false }: FieldsProps & { open?: boolean }) {
  const t = useTranslations('support.terms')
  return (
    <FormSection className="gap-2 pt-4">
      <Disclosure title={t('title')} summary={t('points.purpose')} defaultOpen={open}>
        <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body leading-[1.7] text-ink-soft">
          {MORE_POINTS.map((k) => <li key={k}>{t(`points.${k}`)}</li>)}
        </ul>
      </Disclosure>
      <ButtonLink href="/supporter-terms" target="_blank" variant="quiet" className="self-start">{t('link')}</ButtonLink>
      <SupporterConsentChecks value={value} onChange={onChange} error={error} />
    </FormSection>
  )
}

// 規約が変わったあと、支える側を初めて開いたとき。同意するまで支える側の画面は使えない(相談する側はそのまま使える)
export function SupporterConsentPanel() {
  const t = useTranslations('support.terms')
  const tConsent = useTranslations('app.consent')
  const { refresh, setMode } = useSession()
  const router = useRouter()
  const [choice, setChoice] = useState(NO_SUPPORTER_CONSENT)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me/supporter-consent', { method: 'POST', json: SUPPORTER_CONSENT_JSON })
      await refresh()
    } catch {
      setError(t('error'))
      setBusy(false)
    }
  }
  return (
    <Screen>
      <div className="flex flex-col gap-6 pt-8" data-side="support">
        <div className="flex flex-col gap-2">
          <Heading className="text-balance [word-break:auto-phrase]">{t('updatedTitle')}</Heading>
          <Lead>{t('updatedLead')}</Lead>
        </div>
        <SupporterConsentFields value={choice} onChange={setChoice} open />
        <ErrorNote>{error}</ErrorNote>
        <Button tone="support" variant="night" disabled={!supporterConsentDone(choice) || busy} onClick={() => void submit()}>{t('continue')}</Button>
        <div className="flex flex-col items-start">
          <Button tone="support" variant="quiet" className="text-left" onClick={() => { setMode('consult'); router.push('/home') }}>{t('later')}</Button>
          <ButtonLink href="/me/withdraw" variant="quiet" className="text-left">{tConsent('withdraw')}</ButtonLink>
          <MyApplicationsLink />
        </div>
        <StopPublication />
        <StopShowing />
      </div>
    </Screen>
  )
}
