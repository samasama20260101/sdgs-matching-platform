'use client'

// コーディネーターが開いた相談(#212)。相談の画面(パソコンでは一覧の右)と、相談だけの画面で使う: 相談の中身、相談者に提案した支援団体、登録している支援団体に声をかける、
// 未登録の団体に登録をすすめる、自分たちで支援する。声をかけるのは 1 つの相談につき同じ団体に 1 回
import { useCallback, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, ErrorNote, Facts, Heading, Lead, SectionLabel, Spinner, TextArea, Tip } from '@/components/app/ui'
import { CaseWords } from '@/components/support/CaseWords'
import { Goal, regionText, useSupportCaseTitle } from '@/components/support/caseText'
import type { FaceOption } from '@/components/support/useFace'
import { parseAreaKey } from '@/lib/domain/supportAreas'
import { telHref } from '@/lib/domain/tel'
import type { CoordinatorCaseDetail, SuggestedOrg } from '@/lib/server/coordinator'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { InviteDialog } from './InviteLink'
import { dayText, Dialog } from './parts'
import { ButtonLink, ButtonAnchor } from '@/components/app/ButtonLink'

const FIRST_ORGS = 5
const MORE_ORGS = 20
// 団体の 1 行。名前の右に、できること(声をかける・連絡先)か、済んだことを置く
const ORG_ROW = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-4'
const ORG_NAME = 'flex min-w-0 flex-1 basis-[180px] flex-col gap-1'

type CaseData = {
  case: SupportCaseItem & { description: string; addenda: { id: string; body: string; createdAt: string }[]; since: string | null; wish: string | null }
  locked: boolean
}

// 届いた日時(日本時間)
function arrivedAt(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(iso))
}

// 相談の題と、いまの状態(届いた日時・申し出・声かけ)
function CaseHead({ c, nudged }: { c: CaseData['case']; nudged: number | null }) {
  const t = useTranslations('support.coordinator.case')
  const tCard = useTranslations('support.card')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  const numbers = [
    { key: 'at', label: t('at'), value: arrivedAt(c.createdAt, locale), unit: '' },
    { key: 'offers', label: t('offersLabel'), value: String(c.offersCount), unit: t('unitOffers') },
    ...(nudged === null ? [] : [{ key: 'nudges', label: t('nudgesLabel'), value: String(nudged), unit: t('unitNudges') }]),
  ]
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-6 bg-night px-6 py-6 text-white max-[22.5rem]:px-4 desk:p-8">
      <div className="flex min-w-0 flex-1 basis-[320px] flex-col gap-4">
        <Heading level={2} className="text-balance desk:text-title">{titleOf(c)}</Heading>
        <Facts onNight>
          {c.urgent && <span className="font-bold text-white">{tCard('urgent')}</span>}
          {c.isMinor && <span className="text-white">{tCard('minor')}</span>}
          {c.subjectType !== 'PERSON' && <span>{c.subjectType === 'COMPANY' ? tCard('company') : tCard('community')}</span>}
          {c.areaGoals.map((g) => <Goal key={g} subject={c.subjectType} goal={g} onNight />)}
          {c.regionCode && <span>{regionText(c, locale)}</span>}
        </Facts>
      </div>
      <dl className="m-0 flex flex-wrap gap-x-6 gap-y-2 whitespace-nowrap">
        {numbers.map((n) => (
          <div key={n.key}>
            <dt className="text-note text-on-night">{n.label}</dt>
            <dd className="m-0 text-head tabular-nums">{n.value}<span className="text-note">{n.unit}</span></dd>
          </div>
        ))}
      </dl>
    </header>
  )
}

function NudgeDialog({ caseId, face, target, onClose, onDone }: { caseId: string; face: string; target: { id: string; name: string }; onClose: () => void; onDone: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/support/coordinator/cases/${caseId}/nudge`, { method: 'POST', json: { face, organizationId: target.id, message: message.trim() || null } })
      await onDone()
      onClose()
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(code === 'ALREADY' ? t('case.nudgeAlready') : code === 'RATE_LIMIT' ? t('case.nudgeTooMany') : code === 'NOT_OPEN' ? t('case.notOpen') : code === 'HAS_OFFER' ? t('case.hasOffer') : t('case.nudgeFailed'))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('case.nudgeTitle', { name: target.name })} onClose={onClose}>
      <Lead>{t('case.nudgeBody')}</Lead>
      <TextArea compact label={t('case.nudgeMessage')} placeholder={t('case.nudgeExample')} value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} />
      <span className="text-body leading-[1.7] text-coral">{t('case.nudgeMessageNote')}</span>
      <ErrorNote>{error}</ErrorNote>
      <div className="grid grid-cols-2 gap-4">
        <Button tone="support" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button tone="support" variant="night" disabled={busy} onClick={() => void send()}>{t('case.nudge')}</Button>
      </div>
    </Dialog>
  )
}

function ContactLinks({ org }: { org: SuggestedOrg }) {
  const t = useTranslations('support.coordinator.case')
  const tel = telHref(org.phone)
  if (!tel && !org.website) return null
  return (
    <span className="flex shrink-0 gap-4">
      {tel && <ButtonAnchor href={tel} variant="quiet">{t('call')}</ButtonAnchor>}
      {org.website && <ButtonAnchor href={org.website} target="_blank" rel="noopener noreferrer" variant="quiet">{t('site')}</ButtonAnchor>}
    </span>
  )
}

// 済んだこと(声をかけた・運営に頼んだ)
function Done({ children }: { children: ReactNode }) {
  return <span className="inline-flex shrink-0 items-center gap-1 text-body text-leaf-ink"><LineIcon name="check" size={16} />{children}</span>
}

function RecruitDialog({ caseId, face, org, onClose, onInvite, onDone }: { caseId: string; face: string; org: SuggestedOrg; onClose: () => void; onInvite: () => void; onDone: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/support/coordinator/cases/${caseId}/recruit`, { method: 'POST', json: { face, entryId: org.entryId } })
      await onDone()
      onClose()
    } catch {
      setError(t('case.nudgeFailed'))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('case.recruitTitle', { name: org.name })} onClose={onClose}>
      <section className="flex flex-col items-start gap-2">
        <SectionLabel>{t('case.recruitSelf')}</SectionLabel>
        <span className="text-body leading-[1.7] text-coral">{t('case.recruitSelfNote')}</span>
        <ContactLinks org={org} />
        <Button tone="support" variant="outline" onClick={onInvite}>{t('case.inviteMake')}</Button>
      </section>
      <section className="flex flex-col items-start gap-2 border-t border-line pt-6">
        <SectionLabel>{t('case.recruitOps')}</SectionLabel>
        <Lead>{t('case.recruitOpsNote')}</Lead>
        {org.recruitedAt
          ? <Done>{t('case.recruitedAt', { date: dayText(org.recruitedAt, locale) })}</Done>
          : <Button tone="support" variant="night" disabled={busy} onClick={() => void ask()}>{t('case.recruitOpsDo')}</Button>}
        <ErrorNote>{error}</ErrorNote>
      </section>
      <Button tone="support" variant="quiet" onClick={onClose}>{t('close')}</Button>
    </Dialog>
  )
}

// onAsked: 声をかけた・登録をすすめたあと(一覧の「声かけ n 団体」を読み直す)
export function CaseDetail({ id, face, onAsked }: { id: string; face: FaceOption; onAsked?: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  const tCase = useTranslations('support.case')
  const tCard = useTranslations('support.card')
  const locale = useLocale()
  const query = `?face=${encodeURIComponent(face.key)}`
  const { data: detail, error } = useLoad(useCallback(() => apiFetch<CaseData>(`/api/support/cases/${id}${query}`), [id, query]))
  const { data: orgs, error: orgsError, reload } = useLoad(useCallback(() => apiFetch<CoordinatorCaseDetail>(`/api/support/coordinator/cases/${id}${query}`), [id, query]))
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null)
  const [recruit, setRecruit] = useState<SuggestedOrg | null>(null)
  const [inviting, setInviting] = useState(false)
  const [limit, setLimit] = useState(FIRST_ORGS)

  if (!detail) return error ? <div className="p-6 desk:p-8"><Lead>{tCase('notFound')}</Lead></div> : <Spinner />
  if (detail.locked) return <div className="p-6 desk:p-8"><Lead>{tCase('lockedBody')}</Lead></div>
  if (detail.case.consulteeWithdrawn) return <div className="p-6 desk:p-8"><Lead>{tCard('consulteeWithdrawn')}</Lead></div>
  const c = detail.case
  const open = c.status === 'OPEN'
  // 声をかける・登録をすすめるのは、まだ申し出がない相談だけ(API の askable と同じ)
  const canAsk = open && c.offersCount === 0
  const nudgedAt = new Map((orgs?.nudged ?? []).map((n) => [n.organizationId, n.at]))
  // 紺のボタンは、登録している団体のうち、まだ声をかけていない先頭(いちばん合う)の 1 つだけ
  const best = orgs?.orgs.find((o) => !nudgedAt.has(o.organizationId))?.organizationId ?? null
  const nudgeButton = (organizationId: string, name: string, main = false) => {
    const at = nudgedAt.get(organizationId)
    if (at) return <Done>{t('case.nudgedAt', { date: dayText(at, locale) })}</Done>
    if (!canAsk) return null
    return <Button variant={main ? 'night' : 'outline'} className="shrink-0 px-4" aria-label={t('case.nudgeTitle', { name })} onClick={() => setTarget({ id: organizationId, name })}>{t('case.nudge')}</Button>
  }
  const asked = async () => { await Promise.all([reload(), onAsked?.()]) }
  // パソコンでは、左に相談の中身と自分たちの申し出、右につなぎ先。スマホでは縦 1 列
  return (
    <div className="flex min-w-0 flex-col">
      <CaseHead c={c} nudged={orgs ? orgs.nudged.length : null} />
      <div className="grid grid-cols-1 desk:grid-cols-[minmax(0,10fr)_minmax(0,11fr)]">
        <div className="flex min-w-0 flex-col items-stretch gap-6 px-6 py-6 max-[22.5rem]:px-4 desk:border-r desk:border-line desk:p-8">
          <CaseWords c={c} />
          {open && <ButtonLink href={`/support/cases/${c.id}${query}`} variant="quiet" className="self-start text-left">{t('case.ownOffer')}</ButtonLink>}
        </div>
        <div className="flex min-w-0 flex-col gap-8 px-6 pb-6 max-[22.5rem]:px-4 desk:p-8">
          {!canAsk && <Lead>{open ? t('case.hasOffer') : t('case.notOpen')}</Lead>}
          {!orgs ? (orgsError ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />) : (
            <>
              {orgs.suggested.length > 0 ? (
                <section className="flex flex-col">
                  <div className="flex items-center justify-between gap-2 pb-2">
                    <SectionLabel>{t('case.suggested')}</SectionLabel>
                    <Tip label={t('case.suggestedTip')}>{t('case.suggestedNote')}</Tip>
                  </div>
                  {orgs.suggested.map((o) => (
                    <div key={o.entryId} className={ORG_ROW}>
                      <span className={ORG_NAME}>
                        <span className="text-body font-bold leading-[1.6]">{o.name}</span>
                        <span className="text-note text-mist">{t(`case.kind.${o.kind}`)}</span>
                      </span>
                      {o.kind === 'registered' && o.organizationId ? nudgeButton(o.organizationId, o.name) : o.kind === 'window' ? <ContactLinks org={o} />
                        : o.recruitedAt ? <Done>{t('case.recruitedAt', { date: dayText(o.recruitedAt, locale) })}</Done> : null}
                      {o.kind === 'unregistered' && canAsk && <Button variant={o.recruitedAt ? 'quiet' : 'outline'} className={o.recruitedAt ? undefined : 'shrink-0 px-4'} onClick={() => setRecruit(o)}>{t('case.recruit')}</Button>}
                    </div>
                  ))}
                </section>
              ) : (
                <section className="flex flex-col gap-1 rounded-tool bg-kinari p-4">
                  <SectionLabel>{t('case.noneTitle')}</SectionLabel>
                  <Lead>{t('case.noneBody')}</Lead>
                </section>
              )}
              <section className="flex flex-col items-stretch">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 pb-2">
                  <SectionLabel>{t('case.registered')}</SectionLabel>
                  {orgs.orgs.length > 0 && <span className="text-note text-mist">{t('case.registeredNote')}</span>}
                </div>
                {orgs.orgs.length === 0 && <p className="m-0 border-t border-line py-4 text-body text-mist">{t('case.registeredNone')}</p>}
                {orgs.orgs.slice(0, limit).map((o) => {
                  const goals = o.issueAreas.flatMap((k) => { const a = parseAreaKey(k); return a && a.subject === c.subjectType ? [a.goal] : [] })
                  return (
                    <div key={o.organizationId} className={ORG_ROW}>
                      <span className={ORG_NAME}>
                        <span className="text-body font-bold leading-[1.6]">{o.name}</span>
                        {goals.length > 0 && <Facts>{goals.map((g) => <Goal key={g} subject={c.subjectType} goal={g} />)}</Facts>}
                      </span>
                      {nudgeButton(o.organizationId, o.name, o.organizationId === best)}
                    </div>
                  )
                })}
                {orgs.orgs.length > limit && <Button variant="quiet" className="self-start" onClick={() => setLimit(limit + MORE_ORGS)}>{t('case.more')}</Button>}
                {open && <Button variant="quiet" className="self-start text-left" onClick={() => setInviting(true)}>{t('case.inviteTitle')}</Button>}
              </section>
            </>
          )}
        </div>
      </div>
      {target && <NudgeDialog caseId={c.id} face={face.key} target={target} onClose={() => setTarget(null)} onDone={asked} />}
      {recruit && <RecruitDialog caseId={c.id} face={face.key} org={recruit} onClose={() => setRecruit(null)} onInvite={() => { setRecruit(null); setInviting(true) }} onDone={asked} />}
      {inviting && <InviteDialog face={face} onClose={() => setInviting(false)} />}
    </div>
  )
}
