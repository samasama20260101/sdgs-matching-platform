'use client'

// 代理で相談を登録(盤 23)。本人から同意を得てから。登録したら引き継ぎコードを紙に書いて本人に渡す。
// 困りごとは選ばない。相談者が届けるときと同じく、登録するときに AI が分類する(#133)
import { Suspense, useId, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { useSubmission } from '@/lib/client/submission'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Button, CheckRow, choiceOff, choiceOn, cx, ErrorNote, FieldError, FieldName, Heading, Lead, TextArea, TextField, Tip } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { RegionFields, regionPayload, type RegionDraft } from '@/components/app/ProfileFields'
import { FormSection } from '@/components/support/formParts'
import { HandoverSlip } from '@/components/support/HandoverSlip'
import { ProxyExplanation } from '@/components/support/ProxyExplanation'

// 本人の地域。登録する人の地域は初めに入れない(違う地域の相談として届いてしまう)
const NO_REGION: RegionDraft = { country: 'JP', regionCode: '', municipalityCode: '' }

function Inner() {
  const t = useTranslations('support.proxy')
  const tProfile = useTranslations('app.profile')
  const locale = useLocale()
  const face = useSearchParams().get('face') ?? ''
  const [name, setName] = useState('')
  const [minor, setMinor] = useState<boolean | null>(null)
  const [region, setRegion] = useState(NO_REGION)
  const [words, setWords] = useState('')
  const [consent, setConsent] = useState(false)
  const { formRef, showErrors, showFirstError } = useFormErrors()
  const minorErrorId = useId()
  const submitOnce = useSubmission()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; code: string; expiresAt: string } | null>(null)

  return (
    <RequireMe>
      {(me) => {
        const myOrg = me.faces.organizations.find((o) => `org:${o.organizationId}` === face)
        const pendingOrg = Boolean(myOrg && !myOrg.canSupport)
        const submit = async () => {
          if (!name.trim() || minor === null || !region.country || !words.trim() || !consent) {
            setError(null)
            showFirstError()
            return
          }
          setBusy(true)
          setError(null)
          try {
            setDone(await submitOnce((submissionId) => apiFetch('/api/support/proxy', { method: 'POST', submissionId, json: { face, displayName: name, isMinor: minor, ...regionPayload(region), words, locale, consent: true } })))
          } catch (e) {
            // 断られた理由が分かるときは、それを出す(「登録できませんでした」だけでは何をすればよいか分からない。11/11 代表の Staging メモ 3)
            setError(e instanceof ApiError && e.code === 'NOT_ALLOWED' ? t('notApproved') : t('failed'))
          } finally {
            setBusy(false)
          }
        }
        return (
          <AppFrame tone="support">
            {pendingOrg ? (
              // 審査中の団体の顔で直接開いたときも、入力する前に使えないことを伝える
              <>
                <Heading>{t('title')}</Heading>
                <Lead>{t('notApproved')}</Lead>
                <ButtonLink href="/support" variant="quiet" className="justify-self-start">{t('backHome')}</ButtonLink>
              </>
            ) : done ? (
              <>
                <Heading size={2}>{t('doneTitle', { name })}</Heading>
                <HandoverSlip issued={done} />
                <ButtonLink href={`/cases/${done.id}`} variant="quiet" className="justify-self-start">{t('openCase')}</ButtonLink>
              </>
            ) : (
              <div ref={formRef} className="flex flex-col gap-6">
                <div className="flex items-center gap-2">
                  <Heading>{t('title')}</Heading>
                  <Tip kind="warn" label={t('tipLabel')}>{t('tip')}</Tip>
                </div>
                <TextField label={t('name')} hint={t('nameHint')} error={showErrors && !name.trim() ? t('nameRequired') : null} value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
                <div className="flex flex-col gap-2">
                  <FieldName>{t('minor')}</FieldName>
                  <div role="radiogroup" aria-label={t('minor')} aria-invalid={showErrors && minor === null ? true : undefined} aria-describedby={showErrors && minor === null ? minorErrorId : undefined} className="flex gap-4">
                    {[true, false].map((v) => (
                      <button key={String(v)} type="button" role="radio" aria-checked={minor === v} onClick={() => setMinor(v)} className={cx('min-h-[48px] flex-1 rounded-tool text-body font-bold', minor === v ? choiceOn : choiceOff)}>
                        {v ? t('yes') : t('no')}
                      </button>
                    ))}
                  </div>
                  <FieldError id={minorErrorId}>{showErrors && minor === null && t('minorRequired')}</FieldError>
                </div>
                <RegionFields value={region} onChange={setRegion} countryLabel={t('country')} countryError={showErrors && !region.country ? tProfile('countryError') : null} />
                <TextArea label={t('words')} error={showErrors && !words.trim() ? t('wordsRequired') : null} value={words} maxLength={2000} onChange={(e) => setWords(e.target.value)} />
                {/* 同意をもらう前に、本人に伝えることを見せるか紙で渡してもらう(支え手向け利用規約 第4条2項、#224) */}
                <FormSection label={t('explainLabel')}>
                  <Lead>{t('explainLead')}</Lead>
                  {minor && (
                    <div role="note" className="flex flex-col gap-1 rounded-tool bg-kinari p-4">
                      <FieldName>{t('guardianTitle')}</FieldName>
                      <span className="text-note leading-[1.7] text-ink-soft">{t('guardianBody')}</span>
                    </div>
                  )}
                  <Button tone="support" variant="outline" className="self-start" onClick={() => window.print()}>{t('explainPrint')}</Button>
                  <ProxyExplanation />
                </FormSection>
                <div className="flex flex-col gap-2">
                  <CheckRow checked={consent} onChange={setConsent}>{t('consent')}</CheckRow>
                  <p className="m-0 text-note leading-[1.7] text-ink-soft">{t('consentRecord')}</p>
                </div>
                <ErrorNote>{error}</ErrorNote>
                <Button tone="support" variant="night" disabled={busy || !consent} onClick={() => void submit()}>{busy ? t('submitting') : t('submit')}</Button>
              </div>
            )}
          </AppFrame>
        )
      }}
    </RequireMe>
  )
}

export default function ProxyPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
