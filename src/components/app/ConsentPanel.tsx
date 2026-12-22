'use client'

// 規約とプライバシーポリシーへの同意(盤 70: 同意の画面には「大きく変わる約束」の要約を出し、全文はリンクにする)
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { needsGuardianConsent } from '@/lib/domain/age'
import { GuardianConsentNote } from './GuardianConsentNote'
import { useReadyMe, useSession } from './SessionProvider'
import { Button, buttonClass, ErrorNote, Heading, Lead, Screen } from './ui'

export const CONSENT_POINTS = ['noPersonalInfo', 'whoSees', 'onlyChosen', 'records', 'roles', 'providers'] as const

export function ConsentSummary() {
  const t = useTranslations('app.consent')
  return (
    <div className="flex flex-col gap-2">
      <ol className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
        {CONSENT_POINTS.map((key, i) => (
          <li key={key} className="flex items-baseline gap-4 py-4">
            <span className="w-6 shrink-0 text-t28 font-light leading-none tabular-nums text-night">{i + 1}</span>
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-t14 font-bold">{t(`points.${key}.title`)}</span>
              <span className="text-t12 leading-[1.7] text-ink-soft">{t(`points.${key}.body`)}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-x-6">
        <Link href="/terms" className={buttonClass('quiet')}>{t('terms')}</Link>
        <Link href="/privacy" className={buttonClass('quiet')}>{t('privacy')}</Link>
      </div>
    </div>
  )
}

export function ConsentCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const t = useTranslations('app.consent')
  return (
    <label className="flex min-h-[48px] items-center gap-4 rounded-tool border border-line-strong bg-paper px-4 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-night" />
      <span className="text-t14">{t('agree')}</span>
    </label>
  )
}

export function ConsentPanel() {
  const t = useTranslations('app.consent')
  const { refresh } = useSession()
  const me = useReadyMe()
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me/consents', { method: 'POST', json: { acceptTerms: true } })
      await refresh()
    } catch {
      setError(t('error'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Screen>
      <div className="flex flex-col gap-6 pt-8">
        <div className="flex flex-col gap-2">
          <Heading className="text-balance [word-break:auto-phrase]">{t('updatedTitle')}</Heading>
          <Lead>{t('updatedLead')}</Lead>
        </div>
        <ConsentSummary />
        {me && needsGuardianConsent(me.person.age) && <GuardianConsentNote />}
        <ConsentCheckbox checked={agreed} onChange={setAgreed} />
        <ErrorNote>{error}</ErrorNote>
        <Button variant="night" disabled={!agreed || busy} onClick={() => void submit()}>{t('continue')}</Button>
      </div>
    </Screen>
  )
}
