'use client'

// 規約とプライバシーポリシーへの同意(盤 70: 同意の画面には「大きく変わる約束」の要約を出し、全文はリンクにする)。
// 要点を 1 行ずつ並べ、くわしい中身は開いた先に置く(docs/ui_rules.md「画面の文の量」)。
// 登録の画面と、規約が変わったあとに初めて入ったときの画面で同じものを出す。規約とポリシーが「画面に示す」と約束しているので、
// 次のものは閉じた先だけに入れない(利用規約 前文・第5条3項・5項、ポリシー 第3条1項・第6条4項):
//   - 含まれうる情報と、だれが読むか(要点の 1 行)
//   - 日本の外の会社に渡すこと(国の名前と、その国の制度のページへのリンク)
//   - やりとりの訳(ほかの同意と分けて聞く。選ばなくても使える)
import { useId, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { needsGuardianConsent } from '@/lib/domain/age'
import { ABROAD_DETAILS_OPEN } from '@/lib/domain/consents'
import { GuardianConsentNote } from './GuardianConsentNote'
import { LineIcon } from './LineIcon'
import { useReadyMe, useSession } from './SessionProvider'
import { Button, CheckRow, Chip, Disclosure, ErrorNote, FieldError, Heading, Lead, Screen } from './ui'
import { StopPublication } from '@/components/support/RecordPublication'
import { MyApplicationsLink, StopShowing } from '@/components/support/StopShowing'
import { ButtonAnchor, ButtonLink } from '@/components/app/ButtonLink'

// 画面に出す要点(5 つまで)。abroad だけは中身の形が違う
const CONSENT_POINTS = ['whoSees', 'abroad', 'sensitive', 'thread', 'records'] as const
// 規約が変わったあとの画面で「変更あり」の印を付ける要点(2027-01-04 の版。やりとりの訳にも付ける)。
// 印のない行は変わっていないと読めるので、版を上げるときは、前の版と比べて直す(docs/operations.md §4.1)
const CHANGED_POINTS: readonly string[] = ['whoSees', 'abroad', 'records']
// 日本の外にある会社(ポリシー 第6条の表)
const COMPANIES_ABROAD = ['supabase', 'anthropic', 'cloudflare', 'google', 'discord'] as const
export const FOREIGN_LAW_URL = 'https://www.ppc.go.jp/personalinfo/legal/kaiseihogohou/#gaikoku'

function ConsentPoints({ changed }: { changed: boolean }) {
  const t = useTranslations('app.consent')
  const mark = (key: string) => changed && CHANGED_POINTS.includes(key) && <Chip color="night">{t('changed')}</Chip>
  return (
    <div className="divide-y divide-line border-y border-line">
      {CONSENT_POINTS.map((key) => key === 'abroad' ? (
        <Disclosure key={key} title={t('abroad.title')} summary={t('abroad.summary')} mark={mark(key)} defaultOpen={ABROAD_DETAILS_OPEN}>
          <CompaniesAbroad />
        </Disclosure>
      ) : (
        <Disclosure key={key} title={t(`points.${key}.title`)} summary={t(`points.${key}.summary`)} mark={mark(key)}>
          <Lead className="whitespace-pre-line">{t(`points.${key}.body`)}</Lead>
        </Disclosure>
      ))}
    </div>
  )
}

function CompaniesAbroad() {
  const t = useTranslations('app.consent.abroad')
  const companies = (
    <>
      <Lead className="mb-4">{t('registered')}</Lead>
      <dl className="m-0 flex flex-col gap-4">
        {COMPANIES_ABROAD.map((key) => (
          <div key={key} className="flex flex-col gap-1">
            <dt className="text-body font-bold">{t(`${key}.name`)}</dt>
            <dd className="m-0 text-body leading-[1.7] text-ink-soft">{t(`${key}.body`)}</dd>
          </div>
        ))}
      </dl>
    </>
  )
  return (
    <>
      <Lead>{t('lead')}</Lead>
      <ButtonLink href="/privacy#article-6" variant="quiet" className="self-start text-left">{t('measures')}</ButtonLink>
      {/* 最初から開いて出すときは、会社ごとの表だけをもう 1 段たたむ(画面が長くなりすぎるため。12-23 からの出し方と同じ) */}
      {ABROAD_DETAILS_OPEN ? (
        <details className="group/companies">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-4 text-body font-bold [&::-webkit-details-marker]:hidden">
            {t('details')}
            <LineIcon name="down" size={20} className="shrink-0 text-mist group-open/companies:rotate-180" />
          </summary>
          <div className="pt-2">{companies}</div>
        </details>
      ) : companies}
    </>
  )
}

export type ConsentChoice = { agreed: boolean; translate: boolean }
export const NO_CONSENT: ConsentChoice = { agreed: false, translate: false }

// changed: 規約が変わったあとの画面。変わった要点に印を付ける / error: 同意の印がないまま進もうとしたときの文
export function ConsentFields({ value, onChange, changed = false, error = null }: { value: ConsentChoice; onChange: (v: ConsentChoice) => void; changed?: boolean; error?: string | null }) {
  const t = useTranslations('app.consent')
  const errorId = useId()
  return (
    <div className="flex flex-col gap-4">
      <ConsentPoints changed={changed} />
      <div className="flex flex-wrap gap-x-6">
        <ButtonLink href="/terms" variant="quiet">{t('terms')}</ButtonLink>
        <ButtonLink href="/privacy" variant="quiet">{t('privacy')}</ButtonLink>
        <ButtonAnchor href={FOREIGN_LAW_URL} variant="quiet" className="text-left">{t('abroad.law')}</ButtonAnchor>
      </div>
      <div className="flex flex-col gap-2">
        <CheckRow checked={value.agreed} onChange={(agreed) => onChange({ ...value, agreed })} errorId={error ? errorId : undefined}>{t('agree')}</CheckRow>
        <FieldError id={errorId}>{error}</FieldError>
      </div>
      <div>
        <CheckRow checked={value.translate} onChange={(translate) => onChange({ ...value, translate })}>{t('translate.agree')}</CheckRow>
        <Disclosure title={t('translate.title')} mark={changed && <Chip color="night">{t('changed')}</Chip>}>
          <Lead>{t('translate.body')}</Lead>
          <Lead>{t('translate.note')}</Lead>
        </Disclosure>
      </div>
    </div>
  )
}

export function ConsentPanel() {
  const t = useTranslations('app.consent')
  const { refresh, signOut } = useSession()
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
      <div className="flex flex-col gap-4 pt-6">
        <Heading className="text-balance [word-break:auto-phrase]">{t('updatedTitle')}</Heading>
        {me && needsGuardianConsent(me.person.age) && <GuardianConsentNote />}
        <ConsentFields value={choice} onChange={setChoice} changed />
        <ErrorNote>{error}</ErrorNote>
        <Button variant="night" disabled={!choice.agreed || busy} onClick={() => void submit()}>{t('continue')}</Button>
        <div className="flex flex-wrap gap-x-6">
          <Button variant="quiet" onClick={() => void signOut()}>{t('signOut')}</Button>
          <ButtonLink href="/me/withdraw" variant="quiet" className="text-left">{t('withdraw')}</ButtonLink>
          <MyApplicationsLink />
        </div>
        {/* 運営は社会貢献の記録を持たない(記録の API が断るので、出すと「確認できませんでした」になる) */}
        {me?.person.role !== 'ADMIN' && <StopPublication />}
        <StopShowing />
      </div>
    </Screen>
  )
}
