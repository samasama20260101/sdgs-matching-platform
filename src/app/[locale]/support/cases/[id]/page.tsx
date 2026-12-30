'use client'

// 支える｜相談の詳細と申し出(盤 22 から)。選ばれたらやりとり、中心は解決の報告と共同支援の招待
import { Suspense, use, useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { Link } from '@/i18n/navigation'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { useIndicatorLabel } from '@/lib/client/indicatorLabel'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, Card, DoneNote, ErrorNote, Facts, Heading, Lead, NightBand, SectionLabel, SelectField, Spinner, TextArea, Tip } from '@/components/app/ui'
import { Thread } from '@/components/thread/Thread'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { addendumDate } from '@/lib/domain/caseAddenda'
import { waitingLabel } from '@/lib/domain/schedule'
import { CaseGoals, regionText, useSupportCaseTitle, useWaitingText } from '@/components/support/caseText'
import { CaseWords } from '@/components/support/CaseWords'
import { ButtonLink } from '@/components/app/ButtonLink'

type Detail = {
  case: SupportCaseItem & { description: string; addenda: { id: string; body: string; createdAt: string }[]; outcome: { body: string } | null; since: string | null; wish: string | null; supporterResolvedAt: string | null; createdAt: string }
  myOffer: { id: string; status: string; message: string; acceptedOrder: number | null; invited: boolean; invitedByName?: string | null } | null
  isLead: boolean
  // 前の主担当から引き継いだ時刻
  leadSince: string | null
  member: CaseMember | null
  locked: boolean
}

type CaseMember = {
  userId: string
  displayName: string
  withdrawn: boolean
  isMe: boolean
  active: boolean
  canChange: boolean
  candidates: { userId: string; displayName: string; isMe: boolean }[]
}

function OfferForm({ caseId, face, onDone }: { caseId: string; face: string; onDone: () => Promise<void> }) {
  const t = useTranslations('support.case')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/support/cases/${caseId}/offer`, { method: 'POST', json: { face, message } })
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'PHONE_REQUIRED' ? t('phoneRequired') : t('offerFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-4">
      {/* 低めに出し、書いた分だけ伸ばす(申し出るボタンまでを、最初の 1 画面に近づける) */}
      <TextArea compact style={{ fieldSizing: 'content' }} label={t('offerMessage')} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
      <ErrorNote>{error}</ErrorNote>
      <Button disabled={busy || !message.trim()} onClick={() => void send()}>{t('offer')}</Button>
    </section>
  )
}

// 団体の中で、この相談を受け持つメンバー(#118、11/11 代表の検討キャンバス 5)。管理の人と受け持つ本人が替えられる
function MemberSection({ caseId, face, member, onDone }: { caseId: string; face: string; member: CaseMember; onDone: () => Promise<void> }) {
  const t = useTranslations('support.case')
  const tRow = useTranslations('app.talkRow')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const change = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await apiFetch(`/api/support/cases/${caseId}/member`, { method: 'PATCH', json: { face, memberUserId: next } })
      setNext('')
      setNotice(t('memberChanged'))
      await onDone()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'CONFLICT' ? t('memberConflict') : t('memberChangeFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6">
      <div className="flex items-center gap-2">
        <SectionLabel>{t('member')}</SectionLabel>
        <Tip label={t('memberTipLabel')}>{t('memberTip')}</Tip>
      </div>
      <span className="text-body">{member.withdrawn ? tRow('formerUser') : member.displayName}{member.isMe ? ` ${t('memberMe')}` : ''}</span>
      {!member.active && <Lead>{t('memberLeft')}</Lead>}
      {member.canChange && member.candidates.length > 0 && (
        <div className="flex items-end gap-4">
          <SelectField label={t('memberChange')} value={next} onChange={(e) => setNext(e.target.value)} className="min-w-0 flex-1">
            <option value="">{t('memberChoose')}</option>
            {member.candidates.map((c) => <option key={c.userId} value={c.userId}>{c.displayName}{c.isMe ? ` ${t('memberMe')}` : ''}</option>)}
          </SelectField>
          <Button variant="outline" disabled={busy || !next} onClick={() => void change()}>{t('memberChangeButton')}</Button>
        </div>
      )}
      {notice && <span className="text-body text-leaf-ink">{notice}</span>}
      <ErrorNote>{error}</ErrorNote>
    </section>
  )
}

// 申し出られないときは、理由と次にすることを出す(「いまは申し出られません」だけでは分からない。11/11 代表の Staging メモ 6)
function CannotOffer({ block }: { block: SupportCaseItem['offerBlock'] }) {
  const t = useTranslations('support.case')
  if (block === 'PHONE_REQUIRED') {
    return (
      <section className="flex flex-col items-start gap-4">
        <Lead>{t('cannotOfferPhone')}</Lead>
        <ButtonLink href="/support/join" variant="night">{t('verifyPhoneLink')}</ButtonLink>
      </section>
    )
  }
  const message = block === 'CLOSED' ? t('cannotOfferClosed') : block === 'MFA_REQUIRED' ? t('cannotOfferMfa') : t('cannotOffer')
  return <Lead>{message}</Lead>
}

function InviteForm({ caseId, face }: { caseId: string; face: string }) {
  const t = useTranslations('support.case')
  const [open, setOpen] = useState(false)
  const [orgId, setOrgId] = useState('')
  const [message, setMessage] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  const [orgs, setOrgs] = useState<{ id: string; organization_name: string }[]>([])
  useEffect(() => {
    if (!open) return
    // 招けるのは運営が承認した団体(公開の一覧と同じ)のうち、自分の団体のほか
    fetch('/api/public/supporters').then((r) => r.json()).then((d: { supporters?: { id: string; organization_name: string }[] }) => setOrgs((d.supporters ?? []).filter((o) => face !== `org:${o.id}`))).catch(() => setOrgs([]))
  }, [open, face])
  if (!open) return <Button variant="quiet" className="text-left" onClick={() => setOpen(true)}>{t('invite')}</Button>
  const send = async () => {
    setState('busy')
    try {
      await apiFetch(`/api/support/cases/${caseId}/invite`, { method: 'POST', json: { face, targetOrganizationId: orgId.trim(), message } })
      setState('done')
    } catch {
      setState('error')
    }
  }
  return (
    <Card className="flex w-full flex-col gap-4 p-4">
      <Lead>{t('inviteLead')}</Lead>
      <SelectField label={t('inviteOrg')} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
        <option value="">{t('inviteOrgHint')}</option>
        {orgs.map((o) => <option key={o.id} value={o.id}>{o.organization_name}</option>)}
      </SelectField>
      <TextArea label={t('inviteMessage')} value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
      {state === 'done' ? <span className="text-body text-leaf-ink">{t('invited')}</span> : (
        <Button disabled={state === 'busy' || !orgId.trim() || !message.trim()} onClick={() => void send()}>{t('sendInvite')}</Button>
      )}
      {state === 'error' && <ErrorNote>{t('inviteFailed')}</ErrorNote>}
    </Card>
  )
}

function Inner({ id }: { id: string }) {
  const t = useTranslations('support.case')
  const tCard = useTranslations('support.card')
  const tConsult = useTranslations('consult.case')
  const tOutcome = useTranslations('consult.outcome')
  const waiting = useWaitingText()
  const locale = useLocale()
  const label = useIndicatorLabel()
  const titleOf = useSupportCaseTitle()
  const face = useSearchParams().get('face') ?? ''
  const fetchDetail = useCallback(() => apiFetch<Detail>(`/api/support/cases/${id}?face=${encodeURIComponent(face)}`), [id, face])
  const { data, error: loadError, reload } = useLoad(fetchDetail)
  const [error, setError] = useState<string | null>(null)
  // 取り下げた・支援をやめた・招待を断った(済むと、その欄が消えて、申し出る欄に替わる)
  const [finished, setFinished] = useState<string | null>(null)
  const [withdrawing, setWithdrawing] = useState(false)
  const [reason, setReason] = useState('')

  const loadMessage = loadError ? t('notFound') : null

  const act = async (fn: () => Promise<unknown>, failKey: string, doneText: string | null = null) => {
    setError(null)
    setFinished(null)
    try {
      await fn()
      setFinished(doneText)
      await reload()
    } catch (e) {
      // 解決の報告への返事を待っているあいだは、支援をやめられない(DB の withdraw_offer)
      setError(t(e instanceof ApiError && e.code === 'REPORT_PENDING' ? 'reportPending' : failKey))
    }
  }

  if (!data && loadMessage) return <Lead>{loadMessage}</Lead>
  if (!data) return <Spinner />
  if (data.locked) return <Lead>{t('lockedBody')}</Lead>
  if (data.case.consulteeWithdrawn) {
    return (
      <>
        <Link href="/support" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-night no-underline"><LineIcon name="back" size={20} />{tConsult('home')}</Link>
        <Heading>{titleOf(data.case)}</Heading>
      </>
    )
  }
  const c = data.case
  const subject = c.subjectType
  const mine = data.myOffer
  const accepted = mine?.status === 'ACCEPTED'

  const words = (
    <>
      <CaseWords c={c} />
      {/* 分類した指標(届けるときに AI が選んだもの。v2 の初めの相談は本人が選んだもの)。運営が確かめる前の候補を含む(#133) */}
      {subject && c.indicators.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-note text-mist">
          {c.indicators.map((i) => <li key={`${i.source}${i.code}`}>{`${i.code} ${label(subject, i.code) ?? i.text}`}</li>)}
        </ul>
      )}
    </>
  )

  return (
    <>
      <NightBand className="pt-2 desk:pt-4">
        <Link href="/support" className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-on-night no-underline"><LineIcon name="back" size={20} />{tConsult('home')}</Link>
        <div className="flex flex-col gap-2">
          <span className="text-body text-on-night">{c.subjectName ?? (c.subjectType === 'PERSON' ? t('person') : '')}</span>
          <Heading className="text-balance">{titleOf(c)}</Heading>
        </div>
        <Facts onNight>
          {c.urgent && <span className="font-bold text-white">{tCard('urgent')}</span>}
          {c.isMinor && <span className="text-white">{tCard('minor')}</span>}
          <CaseGoals item={c} onNight />
          {c.regionCode && <span>{regionText(c, locale)}</span>}
          <span>{waiting(waitingLabel(c.waitingHours))}</span>
        </Facts>
      </NightBand>

      {/* 選ばれたあとは、やりとりが主役。相談者の言葉は読み返したいときに開く */}
      {accepted ? (
        <details className="group border-b border-line">
          <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 text-body [&::-webkit-details-marker]:hidden">
            {t('words')}<LineIcon name="down" size={20} className="shrink-0 group-open:rotate-180" />
          </summary>
          <div className="flex flex-col gap-6 pb-6">{words}</div>
        </details>
      ) : <section aria-label={t('words')} className="flex flex-col gap-6">{words}</section>}

      {/* 相談者が解決のあとに書いた経過。選ばれた支え手にだけ届く */}
      {c.outcome && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{tOutcome('title')}</SectionLabel>
          <p className="m-0 whitespace-pre-wrap text-lead leading-[1.9] wrap-anywhere">{c.outcome.body}</p>
        </section>
      )}

      {mine?.status === 'INVITED' && (
        <section className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <SectionLabel>{mine.invitedByName ? t('invitationFrom', { name: mine.invitedByName }) : t('invitation')}</SectionLabel>
          <p className="m-0 whitespace-pre-wrap text-body leading-[1.8]">{mine.message}</p>
          <div className="flex gap-4">
            <Button className="flex-1" onClick={() => void act(() => apiFetch(`/api/support/invitations/${mine.id}`, { method: 'POST', json: { face, action: 'accept' } }), 'acceptFailed')}>{t('acceptInvitation')}</Button>
            <Button variant="outline" onClick={() => void act(() => apiFetch(`/api/support/invitations/${mine.id}`, { method: 'POST', json: { face, action: 'decline' } }), 'declineFailed', t('invitationDeclined'))}>{t('declineInvitation')}</Button>
          </div>
        </section>
      )}

      <DoneNote>{finished}</DoneNote>
      {!mine || ['WITHDRAWN', 'DECLINED'].includes(mine.status) ? (
        c.canOffer ? <OfferForm caseId={c.id} face={face} onDone={async () => { setFinished(null); await reload() }} /> : <CannotOffer block={c.offerBlock} />
      ) : mine.status === 'PENDING' ? (
        <section className="flex flex-col items-start gap-2">
          <SectionLabel>{mine.invited ? t('waitingConsentInvite') : t('pending')}</SectionLabel>
          <p className="m-0 whitespace-pre-wrap text-body leading-[1.8] text-ink-soft">{mine.message}</p>
          <Button variant="quiet" onClick={() => void act(() => apiFetch(`/api/support/cases/${c.id}/offer`, { method: 'DELETE', json: { face } }), 'withdrawFailed', t('withdrawn'))}>{t('withdraw')}</Button>
        </section>
      ) : null}

      {accepted && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <SectionLabel>{c.status === 'RESOLVED' ? t(data.isLead ? 'youLeadDone' : 'youTogetherDone') : data.leadSince ? t('youLeadSince', { date: addendumDate(data.leadSince, locale) }) : t(data.isLead ? 'youLead' : 'youTogether')}</SectionLabel>
            {c.newLead && !c.supporterResolvedAt && <Lead>{t('youLeadNew')}</Lead>}
          </div>
          <Thread key={c.status} caseId={c.id} tone="support" />
          {data.isLead && c.status === 'MATCHED' && (
            c.supporterResolvedAt
              ? <Lead>{t('reported')}</Lead>
              : <Button variant="outline" onClick={() => void act(() => apiFetch(`/api/support/cases/${c.id}/report`, { method: 'POST', json: { face } }), 'reportFailed')}>{t('report')}</Button>
          )}
          {c.status === 'MATCHED' && (
            <div className="flex flex-col items-start gap-2">
              {data.isLead && <InviteForm caseId={c.id} face={face} />}
              {withdrawing ? (
                <Card className="flex w-full flex-col gap-4 p-4">
                  <TextArea label={t('withdrawReason')} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
                  <div className="flex gap-4">
                    <Button variant="danger" disabled={!reason.trim()} className="flex-1" onClick={() => void act(() => apiFetch(`/api/support/cases/${c.id}/offer`, { method: 'DELETE', json: { face, reason } }), 'withdrawMatchedFailed', t('stopped'))}>{t('withdrawMatched')}</Button>
                    <Button variant="outline" onClick={() => setWithdrawing(false)}>{t('back')}</Button>
                  </div>
                </Card>
              ) : <Button variant="quiet" onClick={() => setWithdrawing(true)}>{t('withdrawMatched')}</Button>}
            </div>
          )}
        </section>
      )}

      {data.member && <MemberSection caseId={c.id} face={face} member={data.member} onDone={reload} />}
      <ErrorNote>{error ?? loadMessage}</ErrorNote>
    </>
  )
}

export default function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return (
    <RequireMe>
      {() => (
        <AppFrame tone="support">
          <Suspense fallback={<Spinner />}><Inner id={id} /></Suspense>
        </AppFrame>
      )}
    </RequireMe>
  )
}
