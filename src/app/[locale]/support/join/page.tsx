'use client'

// 支え手になる(盤 21)。同じアカウントのまま支える側になる。あなたの相談は、支える側からは見えない。
// 個人: 本名・得意なこと・遠隔で可・言語、電話番号の確認(申し出るのに必要)
// 団体: 申し込み → 運営が面談 → 承認されると一覧に載る(11/5 の審査の流れ。2段階に分けない)
//   申し込みでは、面談で確かめる6つの点を自己採点してもらう(11/12。面談前の自己採点はこれ1回)
//   会社・地域として相談するために登録した団体(相談のための団体)の管理の人は、その団体のまま申し込める(#131)
//   活動地域(全国か地域)は必ず選ぶ。前もって載せている団体(掲載台帳)に名前の近い団体があれば「この団体でしょうか」と出し、
//   選ばれたら申し込みに残す。運営が承認したときに、載せていた情報を申し込みの内容に合わせる(#140)
import { Suspense, useId, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { supabase } from '@/lib/supabase/client'
import { normalizePhone, phoneChangeError } from '@/lib/domain/accountEmail'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { useRouter } from '@/i18n/navigation'
import { localeLabels, locales, type AppLocale } from '@/i18n/routing'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe, useSession } from '@/components/app/SessionProvider'
import { Button, choiceOff, choiceOn, cx, DoneNote, ErrorNote, FieldError, FieldName, Heading, Lead, Rows, SectionLabel, Segmented, SelectField, Spinner, TextArea, TextField, Tip, Toggle } from '@/components/app/ui'
import type { MeOrganizationFace, MePerson, MeResponse } from '@/lib/client/meTypes'
import { areaSubjectsForFace } from '@/lib/domain/supportAreas'
import { canSupportAtAge } from '@/lib/domain/age'
import { SELF_CHECKS, SUPPORTER_CHECKS, checkAnswers, missingChecks, type SelfCheck, type SupporterCheck } from '@/lib/domain/supporterChecks'
import { normalizeCorporateNumber } from '@/lib/domain/directoryClaim'
import { ServiceAreaPicker, isAreaChoiceComplete, type AreaChoice } from '@/components/support/ServiceAreaPicker'
import { AreaPicker } from '@/components/support/AreaPicker'
import { DirectoryCandidates, useClaimCandidates } from '@/components/support/DirectoryCandidates'
import { FormSection, LinkRow, StepNumber } from '@/components/support/formParts'
import { UnderAge } from '@/components/support/UnderAge'
import { NO_SUPPORTER_CONSENT, SUPPORTER_CONSENT_JSON, SupporterConsentFields, supporterConsentDone } from '@/components/support/SupporterConsent'
import { ButtonLink } from '@/components/app/ButtonLink'
import { ORG_KINDS, ORG_TYPE_OF, type OrgKind } from '@/lib/domain/orgKind'

// 活動地域は文章で聞かず、全国か地域を選んでもらう(#140。前は areas の欄に書いてもらっていた)
const APPLICATION_ITEMS = ['staff', 'safeguarding', 'website', 'howFound'] as const

// onVerified: 確認が済んだ。この欄を閉じて、同じ場所に「電話番号を確認しました」を出す
function PhoneVerify({ onVerified }: { onVerified: () => void }) {
  const t = useTranslations('support.join')
  const { refresh } = useSession()
  const [phone, setPhone] = useState('+81')
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [state, setState] = useState<'idle' | 'busy'>('idle')
  const [error, setError] = useState<string | null>(null)
  // 090-1234-5678 のように 0 から書いても、国番号から書いても同じ形(E.164)にする。
  // ここで確かめた番号は、メールが使えなくなったときに SMS で入る番号にもなる(#155)
  const normalized = normalizePhone(phone)
  const send = async () => {
    setError(null)
    if (!normalized) {
      setError(t('phoneInvalid'))
      return
    }
    setState('busy')
    const { error: e } = await supabase.auth.updateUser({ phone: normalized })
    setState('idle')
    if (e) {
      // 送れなかった理由ごとに言葉を分ける(SMS の会社が断ったときも、これまでは「準備中」と出ていた)
      const kind = phoneChangeError(e)
      setError(kind === 'TAKEN' ? t('phoneTaken')
        : kind === 'TOO_MANY' ? t('smsTooMany')
          : kind === 'INVALID' ? t('phoneInvalid')
            : t('smsSendFailed'))
    } else setSent(true)
  }
  const verify = async () => {
    if (!normalized) return
    setState('busy')
    setError(null)
    const { error: e } = await supabase.auth.verifyOtp({ phone: normalized, token: code, type: 'phone_change' })
    if (e) {
      setState('idle')
      setError(t('codeWrong'))
      return
    }
    try {
      await apiFetch('/api/support/profile/phone', { method: 'POST' })
    } catch {
      setState('idle')
      setError(t('saveFailed'))
      return
    }
    onVerified()
    await refresh()
  }
  return (
    <FormSection label={t('phoneTitle')} tip={{ kind: 'warn', label: t('phoneTipLabel'), text: t('phoneTip') }}>
      {!sent ? (
        <>
          <TextField label={t('phone')} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <Button tone="support" variant="night" disabled={state === 'busy'} onClick={() => void send()}>{t('sendSms')}</Button>
        </>
      ) : (
        <>
          <TextField label={t('smsCode')} inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))} className="max-w-[200px]" />
          <Button tone="support" variant="night" disabled={state === 'busy' || code.length < 6} onClick={() => void verify()}>{t('verifyPhone')}</Button>
        </>
      )}
      <ErrorNote>{error}</ErrorNote>
    </FormSection>
  )
}

function IndividualForm({ person, onDone }: { person: MePerson; onDone: () => void }) {
  const t = useTranslations('support.join')
  const locale = useLocale()
  const recruitmentsOpen = useReadyMe()?.recruitmentsOpen === true
  const [realName, setRealName] = useState('')
  const [skills, setSkills] = useState<string[]>([])
  const [remote, setRemote] = useState(false)
  const [languages, setLanguages] = useState<AppLocale[]>([locale === 'en' || locale === 'es' ? locale : 'ja'])
  const [intro, setIntro] = useState('')
  const [consent, setConsent] = useState(NO_SUPPORTER_CONSENT)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { formRef, showErrors, showFirstError } = useFormErrors()
  const submit = async () => {
    if (!realName.trim() || !supporterConsentDone(consent)) {
      setError(null)
      showFirstError()
      return
    }
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/support/profile', {
        method: 'PUT',
        json: { realName, skillAreas: skills, country: person.country, regionCode: person.regionCode, remoteOk: remote, languages, intro: intro || undefined, ...SUPPORTER_CONSENT_JSON },
      })
      onDone()
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div ref={formRef} className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        {/* 読める相談の範囲は、個人で登録するかを決める材料なので 1 行で見せ、残りを i に置く */}
        <p className="m-0 text-pretty text-body leading-[1.7] text-ink-soft">{t('individualLimit')} <span className="ml-1 inline-flex align-middle"><Tip label={t('individualLimitTipLabel')}>{t('individualLimitTip')}</Tip></span></p>
        <TextField label={<span className="inline-flex items-center gap-2">{t('realName')} <Tip label={t('realNameTipLabel')}>{t('realNameTip')}{recruitmentsOpen && ` ${t('realNameTipRecruit')}`}</Tip></span>} hint={t('realNameHint')} error={showErrors && !realName.trim() ? t('realNameRequired') : null} value={realName} maxLength={100} autoComplete="name" onChange={(e) => setRealName(e.target.value)} />
        {/* 得意なことは相談した人の種類ごとに選ぶ(大項目の名前が種類で違う。個人の支え手は会社と地域の相談だけ) */}
        <div className="flex flex-col gap-2">
          <span className="inline-flex items-center gap-2"><FieldName>{t('skills')}</FieldName><Tip label={t('skills')}>{t('skillsNote')}</Tip></span>
          <AreaPicker subjects={areaSubjectsForFace('INDIVIDUAL')} value={skills} onChange={setSkills} />
        </div>
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1"><Toggle checked={remote} onChange={setRemote} label={t('remote')} /></div>
          <Tip label={t('remote')}>{t('remoteNote')}</Tip>
        </div>
        <div className="flex flex-col gap-2">
          <FieldName>{t('languages')}</FieldName>
          <div className="flex flex-wrap gap-4">
            {locales.map((l) => (
              <label key={l} className="flex min-h-[40px] items-center gap-2 text-body">
                <input type="checkbox" checked={languages.includes(l)} onChange={(e) => setLanguages(e.target.checked ? [...languages, l] : languages.filter((x) => x !== l))} className="h-5 w-5 accent-night" />
                {localeLabels[l]}
              </label>
            ))}
          </div>
        </div>
        <TextArea compact label={t('intro')} value={intro} maxLength={500} onChange={(e) => setIntro(e.target.value)} />
      </div>
      <SupporterConsentFields value={consent} onChange={setConsent} error={showErrors && !supporterConsentDone(consent) ? t('agreeRequired') : null} />
      <ErrorNote>{error}</ErrorNote>
      <Button tone="support" variant="night" disabled={busy || languages.length === 0} onClick={() => void submit()}>{t('registerIndividual')}</Button>
    </div>
  )
}

// showErrors: 答えていない点に誤りの文を出す
function SelfChecks({ choices, notes, showErrors, onChoice, onNote }: {
  showErrors: boolean
  choices: Partial<Record<SupporterCheck, SelfCheck>>
  notes: Partial<Record<SupporterCheck, string>>
  onChoice: (check: SupporterCheck, value: SelfCheck) => void
  onNote: (check: SupporterCheck, value: string) => void
}) {
  const t = useTranslations('support.join')
  const errorId = useId()
  const missing = (check: SupporterCheck) => showErrors && choices[check] === undefined
  return (
    <FormSection label={t('checksTitle')} tip={{ label: t('checksTipLabel'), text: t('checksTip') }}>
      <ol className="m-0 flex list-none flex-col divide-y divide-line border-t border-line p-0">
        {SUPPORTER_CHECKS.map((check, i) => (
          <li key={check} className="flex flex-col gap-4 py-6 last:pb-0">
            <div className="flex items-start gap-4">
              <StepNumber n={i + 1} />
              <span className="flex-1 text-body font-bold leading-[1.7]">{t(`checks.${check}.statement`)}</span>
              <Tip label={t('checksNoteLabel')}>{t(`checks.${check}.note`)}</Tip>
            </div>
            <div role="radiogroup" aria-label={t(`checks.${check}.statement`)} aria-invalid={missing(check) ? true : undefined} aria-describedby={missing(check) ? `${errorId}${check}` : undefined} className="grid grid-cols-2 gap-4">
              {SELF_CHECKS.map((v) => (
                <button key={v} type="button" role="radio" aria-checked={choices[check] === v} onClick={() => onChoice(check, v)} className={cx('min-h-[48px] rounded-tool px-2 text-body font-bold', choices[check] === v ? choiceOn : choiceOff)}>
                  {t(`selfCheck.${v}`)}
                </button>
              ))}
            </div>
            <FieldError id={`${errorId}${check}`}>{missing(check) && t('checkRequired')}</FieldError>
            <TextArea compact label={t(`checks.${check}.prompt`)} value={notes[check] ?? ''} maxLength={2000} rows={2} onChange={(e) => onNote(check, e.target.value)} />
          </li>
        ))}
      </ol>
    </FormSection>
  )
}

// どの団体で申し込むか。相談のための団体の管理の人にだけ出す(#131)
function OrgChoice({ candidates, target, onChange }: { candidates: MeOrganizationFace[]; target: string; onChange: (target: string) => void }) {
  const t = useTranslations('support.join')
  const options = [...candidates.map((o) => ({ key: o.organizationId, label: t('orgChoiceExisting', { name: o.organizationName }) })), { key: NEW_ORG, label: t('orgChoiceNew') }]
  return (
    <FormSection line={false} label={t('orgChoiceTitle')} tip={{ label: t('orgChoiceTipLabel'), text: t('orgChoiceTip') }}>
      <div role="radiogroup" aria-label={t('orgChoiceTitle')} className="flex flex-col gap-2">
        {options.map((o) => (
          <button key={o.key} type="button" role="radio" aria-checked={target === o.key} onClick={() => onChange(o.key)} className={cx('min-h-[48px] rounded-tool px-4 text-left text-body font-bold', target === o.key ? choiceOn : choiceOff)}>
            {o.label}
          </button>
        ))}
      </div>
    </FormSection>
  )
}

const NEW_ORG = 'new'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const FLOW_STEP = 'flex items-center gap-4 py-4'

function OrganizationForm({ person, orgChoices, inviteToken }: { person: MePerson; orgChoices: MeOrganizationFace[]; inviteToken?: string }) {
  const t = useTranslations('support.join')
  const tStart = useTranslations('app.start')
  const tType = useTranslations('common.supporterType')
  // 相談のための団体があれば、その団体で申し込むのを先に出す
  const [target, setTarget] = useState<string>(orgChoices[0]?.organizationId ?? NEW_ORG)
  const existing = orgChoices.find((o) => o.organizationId === target) ?? null
  const [name, setName] = useState('')
  const [kind, setKind] = useState<OrgKind>('NPO')
  const [corporateNumber, setCorporateNumber] = useState('')
  const [areas, setAreas] = useState<AreaChoice>({ nationwide: null, regionCodes: [] })
  // 取り組む社会課題(#211)。選ばなくても申し込める。相談をさがすの並びに使う
  const [issueAreas, setIssueAreas] = useState<string[]>([])
  const [pickedEntry, setPickedEntry] = useState<string | null>(null)
  const [contactEmail, setContactEmail] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [choices, setChoices] = useState<Partial<Record<SupporterCheck, SelfCheck>>>({})
  const [notes, setNotes] = useState<Partial<Record<SupporterCheck, string>>>({})
  const [consent, setConsent] = useState(NO_SUPPORTER_CONSENT)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { refresh } = useSession()
  const corporate = existing ? null : normalizeCorporateNumber(corporateNumber)
  const { candidates, reload: reloadCandidates } = useClaimCandidates(existing ? existing.organizationName : name, corporate)
  // 名前を直して候補から外れた団体は、選んでいないものとして扱う
  const directoryEntryId = candidates.some((c) => c.id === pickedEntry) ? pickedEntry : null
  const { formRef, showErrors, showFirstError } = useFormErrors()
  const nameMissing = !existing && !name.trim()
  const corporateInvalid = !existing && corporateNumber.trim() !== '' && corporate === null
  const areasMissing = !isAreaChoiceComplete(areas)
  const emailInvalid = contactEmail.trim() !== '' && !EMAIL.test(contactEmail.trim())
  const submit = async () => {
    const checks = checkAnswers(choices, notes)
    if (nameMissing || corporateInvalid || areasMissing || emailInvalid || missingChecks(checks).length > 0 || !supporterConsentDone(consent)) {
      setError(null)
      showFirstError()
      return
    }
    setBusy(true)
    setError(null)
    const application = { ...Object.fromEntries(Object.entries(answers).filter(([, v]) => v.trim())), ...checks }
    const serviceAreas = { nationwide: areas.nationwide === true, regionCodes: areas.nationwide === true ? [] : areas.regionCodes }
    try {
      if (existing) {
        // 相談のための団体のまま、支え手の申し込みをする
        await apiFetch(`/api/orgs/${existing.organizationId}/supporter-application`, {
          method: 'POST',
          json: { contactEmail: contactEmail.trim() || null, application, ...SUPPORTER_CONSENT_JSON, serviceAreas, issueAreas, directoryEntryId, inviteToken },
        })
      } else {
        await apiFetch('/api/orgs', {
          method: 'POST',
          json: {
            name,
            orgType: ORG_TYPE_OF[kind],
            purpose: 'SUPPORT',
            country: person.country,
            regionCode: person.regionCode,
            corporateNumber: corporate,
            contactEmail: contactEmail.trim() || null,
            application,
            ...SUPPORTER_CONSENT_JSON,
            serviceAreas,
            issueAreas,
            directoryEntryId,
            inviteToken,
          },
        })
      }
      await refresh()
      setDone(true)
    } catch (e) {
      // 選んだ団体が、そのあいだにほかの支援団体と結ばれたときなど。候補を探し直して選び直してもらう
      if (e instanceof ApiError && e.code === 'DIRECTORY_ENTRY_UNAVAILABLE') {
        setPickedEntry(null)
        void reloadCandidates()
        setError(t('claimUnavailable'))
      } else {
        setError(t('saveFailed'))
      }
    } finally {
      setBusy(false)
    }
  }
  if (done) {
    return (
      <section className="flex flex-col items-start gap-4">
        <Heading level={2}>{t('appliedTitle')}</Heading>
        <Lead>{t('appliedBody')}</Lead>
        <ButtonLink href="/support" variant="night">{t('toSupportHome')}</ButtonLink>
      </section>
    )
  }
  return (
    <div ref={formRef} className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <SectionLabel>{t('flowTitle')}</SectionLabel>
        <ol className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0 text-body leading-[1.7]">
          <li className={FLOW_STEP}><StepNumber n={1} /><span>{t('flow.apply')}</span></li>
          {/* 面談する理由は i の裏に(11/27 の登録面談で代表が「説明が分かりにくい」。#175) */}
          <li className={FLOW_STEP}><StepNumber n={2} /><span className="inline-flex items-center gap-2">{t('flow.interview')} <Tip label={t('flow.interviewWhyLabel')}>{t('flow.interviewWhy')}</Tip></span></li>
          <li className={FLOW_STEP}><StepNumber n={3} /><span>{t('flow.approved')}</span></li>
        </ol>
      </section>
      {orgChoices.length > 0 && <OrgChoice candidates={orgChoices} target={target} onChange={setTarget} />}
      {!existing && (
        <div className="flex flex-col gap-6">
          <TextField label={t('orgName')} hint={t('orgNameHint')} error={showErrors && nameMissing ? t('orgNameRequired') : null} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <TextField
            label={<span className="inline-flex items-center gap-2">{t('corporateNumber')} <Tip label={t('corporateNumberTipLabel')}>{t('corporateNumberTip')}</Tip></span>}
            error={showErrors && corporateInvalid ? t('corporateNumberInvalid') : null}
            inputMode="numeric" autoComplete="off" maxLength={20} value={corporateNumber} onChange={(e) => setCorporateNumber(e.target.value)}
          />
        </div>
      )}
      <DirectoryCandidates candidates={candidates} selected={directoryEntryId} onSelect={setPickedEntry} />
      <FormSection className="gap-6">
        {!existing && (
          <SelectField label={t('orgType')} value={kind} onChange={(e) => setKind(ORG_KINDS.find((x) => x === e.target.value) ?? 'OTHER')}>
            {ORG_KINDS.map((o) => <option key={o} value={o}>{tType(o)}</option>)}
          </SelectField>
        )}
        <div className="flex flex-col gap-2">
          <span className="inline-flex items-center gap-2"><FieldName>{t('areas')}</FieldName><Tip label={t('areasTipLabel')}>{t('areasTip')}</Tip></span>
          <ServiceAreaPicker country={person.country} value={areas} onChange={setAreas} label={t('areas')} error={showErrors && areasMissing ? t('areasRequired') : null} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="inline-flex items-center gap-2"><FieldName>{t('issueAreas')}</FieldName><Tip label={t('issueAreas')}>{t('issueAreasTip')}</Tip></span>
          <AreaPicker subjects={areaSubjectsForFace('ORGANIZATION')} value={issueAreas} onChange={setIssueAreas} />
        </div>
        <TextField label={<span className="inline-flex items-center gap-2">{t('contactEmail')} <Tip label={t('contactEmailTipLabel')}>{t('contactEmailTip')}</Tip></span>} type="email" error={showErrors && emailInvalid ? tStart('emailInvalid') : null} value={contactEmail} maxLength={254} onChange={(e) => setContactEmail(e.target.value)} />
      </FormSection>
      <SelfChecks choices={choices} notes={notes} showErrors={showErrors} onChoice={(c, v) => setChoices({ ...choices, [c]: v })} onNote={(c, v) => setNotes({ ...notes, [c]: v })} />
      <FormSection className="gap-6">
        {APPLICATION_ITEMS.map((k) => (
          <TextArea compact key={k} label={t(`application.${k}`)} value={answers[k] ?? ''} maxLength={2000} rows={3} onChange={(e) => setAnswers({ ...answers, [k]: e.target.value })} />
        ))}
      </FormSection>
      <SupporterConsentFields value={consent} onChange={setConsent} error={showErrors && !supporterConsentDone(consent) ? t('agreeRequired') : null} />
      <ErrorNote>{error}</ErrorNote>
      <Button tone="support" variant="night" disabled={busy} onClick={() => void submit()}>{t('apply')}</Button>
    </div>
  )
}

function JoinBody({ me }: { me: Extract<MeResponse, { onboarded: true }> }) {
  const t = useTranslations('support.join')
  const tCoordinator = useTranslations('support.coordinator')
  const tProfile = useTranslations('support.profile')
  const router = useRouter()
  // コーディネーターの招待リンク(/invite/<token>)から来た人(#212)
  const inviteToken = useSearchParams().get('invite')?.slice(0, 64) || undefined
  const candidates = me.faces.organizations.filter((o) => o.canApplySupporter)
  // 開いたときに、相談のための団体で申し込める人には団体を、ほかの人には個人を先に出す。
  // 最初の 1 回だけ決める(申し込んで読み直すと申し込める団体がなくなり、受け付けた表示ごと個人に切り替わってしまう)
  const [tab, setTab] = useState<'individual' | 'organization'>(() => (candidates.length > 0 || inviteToken ? 'organization' : 'individual'))
  const [registered, setRegistered] = useState(false)
  // 今ここで確認した(読み直しが失敗しても、済んだ表示にする)
  const [phoneDone, setPhoneDone] = useState(false)
  const phoneVerified = phoneDone || me.faces.individual?.phoneVerified === true
  const { refresh } = useSession()
  return (
    <AppFrame tone="support">
      <div className="flex items-center gap-2">
        <Heading>{t('title')}</Heading>
        <Tip label={t('tipLabel')}>{t('tip')}</Tip>
      </div>
      {!canSupportAtAge(me.person.age) ? (
        <UnderAge />
      ) : (
        <>
        {/* スペイン語の名前は長く、スマホの幅を超えるので折り返す */}
        <Segmented role="tablist" label={t('title')} value={tab} onChange={setTab} options={(['individual', 'organization'] as const).map((key) => ({ key, text: t(`tab.${key}`) }))} className="max-w-full justify-self-start [&>button]:whitespace-normal [&>button]:py-1 [&>button]:leading-[1.4]" />
        {tab === 'individual' ? (
          me.faces.individual || registered ? (
            <div className="flex flex-col gap-6">
              <Lead>{t('individualRegistered')}</Lead>
              {/* 確認が済んだら、欄のあった場所に、済んだことを出したままにする */}
              <div>
                <DoneNote>{phoneVerified && t('phoneDone')}</DoneNote>
                {!phoneVerified && <PhoneVerify onVerified={() => setPhoneDone(true)} />}
              </div>
              <Rows><LinkRow href="/support/profile">{tProfile('title')}</LinkRow></Rows>
              {/* 番号を確かめるまでは、確かめるほうを主な操作にする */}
              <Button tone="support" variant={phoneVerified ? 'night' : 'outline'} onClick={() => router.push('/support')}>{t('toSupportHome')}</Button>
            </div>
          ) : (
            <IndividualForm person={me.person} onDone={() => { setRegistered(true); void refresh() }} />
          )
        ) : (
          <OrganizationForm person={me.person} orgChoices={candidates} inviteToken={inviteToken} />
        )}
        {/* 市区町村と中間支援団体は、面談の審査なしの契約で使う(#212) */}
        {me.coordinatorApplicationsOpen && <Rows><LinkRow href="/support/join/coordinator">{tCoordinator('apply.entry')}</LinkRow></Rows>}
        </>
      )}
    </AppFrame>
  )
}

function Join() {
  return <RequireMe>{(me) => <Suspense fallback={<Spinner />}><JoinBody me={me} /></Suspense>}</RequireMe>
}

export default function JoinPage() {
  return <Join />
}
