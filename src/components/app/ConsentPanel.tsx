'use client'

// 規約とプライバシーポリシーへの同意(盤 70: 同意の画面には「大きく変わる約束」の要約を出し、全文はリンクにする)。
// 登録の画面と、規約が変わったあとに初めて入ったときの画面で同じものを出す(利用規約 第5条3項・5項、ポリシー 第3条1項・第6条4項):
//   - 含まれうる情報と、だれが読むか
//   - 日本の外の会社に渡すこと(国の名前と、その国の制度のページへのリンク)
//   - やりとりの訳(ほかの同意と分けて聞く。選ばなくても使える)
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { needsGuardianConsent } from '@/lib/domain/age'
import { GuardianConsentNote } from './GuardianConsentNote'
import { LineIcon } from './LineIcon'
import { useReadyMe, useSession } from './SessionProvider'
import { Button, ErrorNote, FieldName, Frame, Heading, Lead, Screen } from './ui'
import { ButtonAnchor, ButtonLink } from '@/components/app/ButtonLink'

const CONSENT_POINTS = ['asks', 'whoSees', 'sensitive', 'thread', 'onlyChosen', 'records'] as const
// 日本の外にある会社(ポリシー 第6条の表)
const COMPANIES_ABROAD = ['supabase', 'anthropic', 'cloudflare', 'google', 'discord'] as const
const FOREIGN_LAW_URL = 'https://www.ppc.go.jp/personalinfo/legal/kaiseihogohou/#gaikoku'

function ConsentSummary() {
  const t = useTranslations('app.consent')
  return (
    <div className="flex flex-col gap-2">
      <ul className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
        {CONSENT_POINTS.map((key) => (
          <li key={key} className="flex flex-col gap-1 py-4">
            <FieldName>{t(`points.${key}.title`)}</FieldName>
            <span className="text-body leading-[1.7] text-pretty text-ink-soft">{t(`points.${key}.body`)}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-x-6">
        <ButtonLink href="/terms" variant="quiet">{t('terms')}</ButtonLink>
        <ButtonLink href="/privacy" variant="quiet">{t('privacy')}</ButtonLink>
      </div>
    </div>
  )
}

function CompaniesAbroad() {
  const t = useTranslations('app.consent.abroad')
  return (
    <Frame title={t('title')}>
      <Lead>{t('lead')}</Lead>
      <div className="flex flex-col items-start gap-2">
        <ButtonAnchor href={FOREIGN_LAW_URL} variant="quiet" className="text-left">{t('law')}</ButtonAnchor>
        <ButtonLink href="/privacy" variant="quiet" className="text-left">{t('measures')}</ButtonLink>
      </div>
      <details className="group border-t border-line">
        <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 text-body font-bold [&::-webkit-details-marker]:hidden">
          {t('details')}
          <LineIcon name="down" size={20} className="shrink-0 group-open:rotate-180" />
        </summary>
        <dl className="m-0 flex flex-col gap-4 pb-2">
          {COMPANIES_ABROAD.map((key) => (
            <div key={key} className="flex flex-col gap-1">
              <dt className="text-body font-bold">{t(`${key}.name`)}</dt>
              <dd className="m-0 text-body leading-[1.7] text-ink-soft">{t(`${key}.body`)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </Frame>
  )
}

function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: string }) {
  return (
    <label className="flex min-h-[56px] cursor-pointer items-center gap-4 rounded-tool border border-field bg-paper px-4 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-night" />
      <span className="text-body leading-[1.6]">{children}</span>
    </label>
  )
}

export type ConsentChoice = { agreed: boolean; translate: boolean }
export const NO_CONSENT: ConsentChoice = { agreed: false, translate: false }

export function ConsentFields({ value, onChange }: { value: ConsentChoice; onChange: (v: ConsentChoice) => void }) {
  const t = useTranslations('app.consent')
  return (
    <>
      <ConsentSummary />
      <CompaniesAbroad />
      <div className="flex flex-col gap-2">
        <CheckRow checked={value.agreed} onChange={(agreed) => onChange({ ...value, agreed })}>{t('agree')}</CheckRow>
        <p className="m-0 text-body text-ink-soft">{t('agreeNote')}</p>
      </div>
      <Frame title={t('translate.title')}>
        <Lead>{t('translate.body')}</Lead>
        <CheckRow checked={value.translate} onChange={(translate) => onChange({ ...value, translate })}>{t('translate.agree')}</CheckRow>
        <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('translate.note')}</p>
      </Frame>
    </>
  )
}

export function ConsentPanel() {
  const t = useTranslations('app.consent')
  const { refresh } = useSession()
  const me = useReadyMe()
  const [choice, setChoice] = useState(NO_CONSENT)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me/consents', { method: 'POST', json: { acceptTerms: true, translate: choice.translate } })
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
        {me && needsGuardianConsent(me.person.age) && <GuardianConsentNote />}
        <ConsentFields value={choice} onChange={setChoice} />
        <ErrorNote>{error}</ErrorNote>
        <Button variant="night" disabled={!choice.agreed || busy} onClick={() => void submit()}>{t('continue')}</Button>
      </div>
    </Screen>
  )
}
