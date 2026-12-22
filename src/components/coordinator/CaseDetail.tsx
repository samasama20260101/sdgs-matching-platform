'use client'

// コーディネーターが開いた相談(#212)。相談の画面(パソコンでは一覧の右)と、相談だけの画面で使う: 相談の中身、相談者に提案した支援団体、登録している支援団体に声をかける、
// 未登録の団体に登録をすすめる、自分たちで支援する。声をかけるのは 1 つの相談につき同じ団体に 1 回
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { Button, Card, Chip, cx, ErrorNote, Heading, Lead, SectionLabel, Spinner, TextArea } from '@/components/app/ui'
import { regionText, useSupportCaseTitle, WaitingText } from '@/components/support/caseText'
import type { FaceOption } from '@/components/support/useFace'
import { addendumDate } from '@/lib/domain/caseAddenda'
import { waitingLabel } from '@/lib/domain/schedule'
import { parseAreaKey } from '@/lib/domain/supportAreas'
import { telHref } from '@/lib/domain/tel'
import type { CoordinatorCaseDetail, SuggestedOrg } from '@/lib/server/coordinator'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { InviteDialog } from './InviteLink'
import { dayText, Dialog, GoalChip } from './parts'

const FIRST_ORGS = 5
const MORE_ORGS = 20
// 団体の 1 行。スマホではボタンを下に、パソコンでは右に置く
const ORG_ROW = 'flex flex-col gap-2.5 p-3.5 desk:flex-row desk:flex-wrap desk:items-center desk:justify-between'
const ORG_NAME = 'flex min-w-0 desk:flex-1 desk:basis-[180px]'

type CaseData = {
  case: SupportCaseItem & { description: string; addenda: { id: string; body: string; createdAt: string }[]; since: string | null; wish: string | null }
  locked: boolean
}

function CaseBody({ data }: { data: CaseData }) {
  const t = useTranslations('support.coordinator')
  const tCase = useTranslations('support.case')
  const tCard = useTranslations('support.card')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  const c = data.case
  return (
    <Card tone="support" className="flex flex-col gap-2.5 p-4">
      <Heading level={2}>{titleOf(c)}</Heading>
      <span className="flex flex-wrap gap-1">
        {c.areaGoals.map((g) => <GoalChip key={g} subject={c.subjectType} goal={g} />)}
        {c.urgent && <Chip color="coral">{tCard('urgent')}</Chip>}
        {c.isMinor && <Chip color="lamp">{tCard('minor')}</Chip>}
        {c.regionCode && <Chip>{regionText(c, locale)}</Chip>}
      </span>
      <p className="m-0 whitespace-pre-wrap text-t14 leading-[1.75]">{c.description}</p>
      {c.since && <p className="m-0 text-t13 text-ink-soft">{tCase('since')}: {c.since}</p>}
      {c.wish && <p className="m-0 text-t13 text-ink-soft">{tCase('wish')}: {c.wish}</p>}
      {c.addenda.map((a) => (
        <div key={a.id} className="flex flex-col gap-1 border-t border-line pt-2">
          <span className="text-t12 font-bold text-mist">{tCase('addedOn', { date: addendumDate(a.createdAt, locale) })}</span>
          <p className="m-0 whitespace-pre-wrap text-t14 leading-[1.75]">{a.body}</p>
        </div>
      ))}
      <span className="flex flex-wrap items-center gap-x-3 text-t12"><WaitingText wait={waitingLabel(c.waitingHours)} /><span className="text-mist">{t('case.offers', { count: c.offersCount })}</span></span>
    </Card>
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
      <span className="text-t12_5 font-bold leading-[1.7] text-coral">{t('case.nudgeMessageNote')}</span>
      <ErrorNote>{error}</ErrorNote>
      <div className="grid grid-cols-2 gap-2">
        <Button tone="support" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button tone="support" variant="night" disabled={busy} onClick={() => void send()}>{t('case.nudge')}</Button>
      </div>
    </Dialog>
  )
}

const contactLink = 'inline-flex min-h-[44px] items-center justify-center rounded-tool border-[1.5px] border-line-strong bg-paper px-4 text-t13_5 font-bold text-ink no-underline'

function ContactLinks({ org }: { org: SuggestedOrg }) {
  const t = useTranslations('support.coordinator.case')
  const tel = telHref(org.phone)
  if (!tel && !org.website) return null
  return (
    <span className="flex flex-wrap gap-2">
      {tel && <a href={tel} className={contactLink}>{t('call')}</a>}
      {org.website && <a href={org.website} target="_blank" rel="noopener noreferrer" className={contactLink}>{t('site')}</a>}
    </span>
  )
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
      <section className="flex flex-col gap-2.5">
        <span className="text-t14_5 font-bold">{t('case.recruitSelf')}</span>
        <span className="text-t12_5 font-bold leading-[1.7] text-coral">{t('case.recruitSelfNote')}</span>
        <ContactLinks org={org} />
        <Button tone="support" variant="outline" onClick={onInvite}>{t('case.inviteMake')}</Button>
      </section>
      <section className="flex flex-col gap-2.5 border-t border-line pt-4">
        <span className="text-t14_5 font-bold">{t('case.recruitOps')}</span>
        <Lead>{t('case.recruitOpsNote')}</Lead>
        {org.recruitedAt
          ? <span className="text-t13 font-bold text-leaf-ink">{t('case.recruitedAt', { date: dayText(org.recruitedAt, locale) })}</span>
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
  const locale = useLocale()
  const query = `?face=${encodeURIComponent(face.key)}`
  const { data: detail, error } = useLoad(useCallback(() => apiFetch<CaseData>(`/api/support/cases/${id}${query}`), [id, query]))
  const { data: orgs, error: orgsError, reload } = useLoad(useCallback(() => apiFetch<CoordinatorCaseDetail>(`/api/support/coordinator/cases/${id}${query}`), [id, query]))
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null)
  const [recruit, setRecruit] = useState<SuggestedOrg | null>(null)
  const [inviting, setInviting] = useState(false)
  const [limit, setLimit] = useState(FIRST_ORGS)

  if (!detail) return error ? <Card tone="support" className="p-4"><Lead>{tCase('notFound')}</Lead></Card> : <Spinner />
  if (detail.locked) return <Card tone="support" className="p-4"><Lead>{tCase('lockedBody')}</Lead></Card>
  const c = detail.case
  const open = c.status === 'OPEN'
  // 声をかける・登録をすすめるのは、まだ申し出がない相談だけ(API の askable と同じ)
  const canAsk = open && c.offersCount === 0
  const nudgedAt = new Map((orgs?.nudged ?? []).map((n) => [n.organizationId, n.at]))
  const nudgeButton = (organizationId: string, name: string) => {
    const at = nudgedAt.get(organizationId)
    if (at) return <span className="text-t12_5 font-bold text-leaf-ink desk:shrink-0">{t('case.nudgedAt', { date: dayText(at, locale) })}</span>
    if (!canAsk) return null
    return <Button tone="support" variant="outline" className="min-h-[44px] text-t13_5 desk:shrink-0" onClick={() => setTarget({ id: organizationId, name })}>{t('case.nudge')}</Button>
  }
  const asked = async () => { await Promise.all([reload(), onAsked?.()]) }
  // パソコンでは、左に相談の中身と自分たちの申し出、右につなぎ先。スマホでは縦 1 列(つなぎ先のあとに自分たちの申し出)
  return (
    <div className="flex flex-col gap-3 desk:grid desk:grid-cols-2 desk:grid-rows-[auto_1fr] desk:items-start desk:gap-4">
      <CaseBody data={detail} />
      <div className="flex min-w-0 flex-col gap-3 desk:col-start-2 desk:row-span-2 desk:row-start-1">
        {!canAsk && <Card tone="support" className="p-4"><Lead>{open ? t('case.hasOffer') : t('case.notOpen')}</Lead></Card>}
        {!orgs ? (orgsError ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />) : (
          <>
            {orgs.suggested.length > 0 ? (
              <section className="flex flex-col gap-2">
                <SectionLabel>{t('case.suggested')}</SectionLabel>
                <span className="px-1 text-t12_5 text-ink-soft">{t('case.suggestedNote')}</span>
                {orgs.suggested.map((o) => (
                  <Card key={o.entryId} tone="support" className={ORG_ROW}>
                    <span className={cx(ORG_NAME, 'items-start justify-between gap-2 desk:flex-col desk:justify-start desk:gap-1.5')}>
                      <span className="text-t14_5 font-bold leading-[1.5]">{o.name}</span>
                      <Chip color={o.kind === 'registered' ? 'leaf' : 'outline'} className="shrink-0">{t(`case.kind.${o.kind}`)}</Chip>
                    </span>
                    {o.kind === 'registered' && o.organizationId ? nudgeButton(o.organizationId, o.name) : o.kind === 'window' ? <ContactLinks org={o} /> : (
                      <>
                        {o.recruitedAt && <span className="text-t12_5 font-bold text-leaf-ink">{t('case.recruitedAt', { date: dayText(o.recruitedAt, locale) })}</span>}
                        {canAsk && <Button tone="support" variant="outline" className="min-h-[44px] text-t13_5 desk:shrink-0" onClick={() => setRecruit(o)}>{t('case.recruit')}</Button>}
                      </>
                    )}
                  </Card>
                ))}
              </section>
            ) : (
              <Card tone="support" className="flex flex-col gap-1.5 bg-tomoshibi-soft p-4">
                <span className="text-t15 font-bold">{t('case.noneTitle')}</span>
                <Lead>{t('case.noneBody')}</Lead>
              </Card>
            )}
            <section className="flex flex-col gap-2">
              <SectionLabel>{t('case.registered')}</SectionLabel>
              {orgs.orgs.length > 0
                ? <span className="px-1 text-t12_5 text-ink-soft">{t('case.registeredNote')}</span>
                : <span className="px-1 text-t13 text-mist">{t('case.registeredNone')}</span>}
              {orgs.orgs.slice(0, limit).map((o) => {
                const goals = o.issueAreas.flatMap((k) => { const a = parseAreaKey(k); return a && a.subject === c.subjectType ? [a.goal] : [] })
                return (
                  <Card key={o.organizationId} tone="support" className={ORG_ROW}>
                    <span className={cx(ORG_NAME, 'flex-col gap-2.5 desk:gap-1.5')}>
                      <span className="text-t14_5 font-bold leading-[1.5]">{o.name}</span>
                      {goals.length > 0 && <span className="flex flex-wrap gap-1">{goals.map((g) => <GoalChip key={g} subject={c.subjectType} goal={g} />)}</span>}
                    </span>
                    {nudgeButton(o.organizationId, o.name)}
                  </Card>
                )
              })}
              {orgs.orgs.length > limit && <Button tone="support" variant="quiet" onClick={() => setLimit(limit + MORE_ORGS)}>{t('case.more')}</Button>}
            </section>
          </>
        )}
        {open && (
          <Card tone="support" className="flex flex-col gap-2.5 p-4">
            <span className="text-t14_5 font-bold">{t('case.inviteTitle')}</span>
            <Lead>{t('case.inviteBody')}</Lead>
            <Button tone="support" variant="outline" onClick={() => setInviting(true)}>{t('case.inviteMake')}</Button>
          </Card>
        )}
      </div>
      {open && (
        <Card tone="support" className="flex flex-col gap-2.5 p-4 desk:col-start-1 desk:row-start-2">
          <span className="text-t14_5 font-bold">{t('case.ownTitle')}</span>
          <Link href={`/support/cases/${c.id}${query}`} className={cx(contactLink, 'min-h-[48px]')}>{t('case.ownOffer')}</Link>
        </Card>
      )}
      {target && <NudgeDialog caseId={c.id} face={face.key} target={target} onClose={() => setTarget(null)} onDone={asked} />}
      {recruit && <RecruitDialog caseId={c.id} face={face.key} org={recruit} onClose={() => setRecruit(null)} onInvite={() => { setRecruit(null); setInviting(true) }} onDone={asked} />}
      {inviting && <InviteDialog face={face} onClose={() => setInviting(false)} />}
    </div>
  )
}
