'use client'

// 支える｜ホーム(盤 20、#219): 一番上の紺の面に「あなたの番」(返す番のやりとり・招かれた相談)、あなたに合う新しい相談(画面の見直し 所見 7)。
// 返す番も声かけもないときは、いちばん合う相談を紺の面に出す
import { useEffect, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Card, Chip, Facts, Heading, Lead, RowArrow, Rows, SectionLabel, Spinner, Tip } from '@/components/app/ui'
import { TurnBand, type TurnItem } from '@/components/app/TurnBand'
import { CaseFacts, CaseHero, CaseRow, supportCaseHref } from '@/components/support/CaseRow'
import { useApplied } from '@/components/support/useApplied'
import { FacePicker, useFace } from '@/components/support/useFace'
import { regionText, useSupportCaseTitle, useWaitingText } from '@/components/support/caseText'
import { Invitations } from '@/components/support/Invitations'
import { messageTime, TalkRow } from '@/components/thread/TalkRow'
import { matchMailGuide } from '@/lib/domain/matchMail'
import { waitingLabel } from '@/lib/domain/schedule'
import { sortTalks, talkTurn } from '@/lib/domain/talk'
import { coordinatorHref } from '@/components/coordinator/CoordinatorPage'
import { dayText } from '@/components/coordinator/parts'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import type { ReceivedNudge } from '@/lib/server/coordinator'
import { ButtonLink } from '@/components/app/ButtonLink'

// 行の全体が押せる、ほかの画面への入口
function EntryRow({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-[56px] items-center justify-between gap-4 py-2 text-body text-ink no-underline hover:bg-kinari">
        <span>{children}</span><RowArrow />
      </Link>
    </li>
  )
}

function Home() {
  const t = useTranslations('support.home')
  const locale = useLocale()
  const tCard = useTranslations('support.card')
  const tProfile = useTranslations('support.profile')
  const tRecruit = useTranslations('support.recruit')
  const tCoordinator = useTranslations('support.coordinator')
  const titleOf = useSupportCaseTitle()
  const waitingText = useWaitingText()
  const { options, current, choose } = useFace()
  const me = useReadyMe()
  const applicationsOpen = me?.coordinatorApplicationsOpen === true
  const recruitmentsOpen = me?.recruitmentsOpen === true
  // 団体の招待に参加した・断ったことの知らせ。参加すると、この画面の中身が入れ替わる
  const [answered, setAnswered] = useState<string | null>(null)
  const [involved, setInvolved] = useState<SupportCaseItem[] | null>(null)
  const [fresh, setFresh] = useState<SupportCaseItem[] | null>(null)
  // どの立場の声かけかと一緒に持つ(立場を切り替えたら、前の団体の分を出さない)
  const [received, setReceived] = useState<{ face: string; nudges: ReceivedNudge[] } | null>(null)
  const [waiting, setWaiting] = useState<{ face: string; count: number } | null>(null)
  const [mailSetup, setMailSetup] = useState<{ face: string; matchable: boolean; email: boolean; regionsListed: boolean } | null>(null)
  // 顔の key(文字列)で読み直す。/api/me を読み直すたびに顔の中身が作り直されても、同じ顔なら読み直さない
  const faceKey = current?.key ?? null
  const coordinator = current?.coordinator === true
  // 審査中の団体には相談が見えず、代理の登録もできない(visibility.ts・/api/support/proxy)
  const pendingOrg = current?.kind === 'ORGANIZATION' && !current.approved
  useEffect(() => {
    if (!faceKey) return
    const face = encodeURIComponent(faceKey)
    apiFetch<{ cases: SupportCaseItem[] }>(`/api/support/involved?face=${face}`).then((d) => setInvolved(d.cases)).catch(() => setInvolved([]))
    apiFetch<{ cases: SupportCaseItem[] }>(`/api/support/cases?face=${face}&involvement=notOffered`).then((d) => setFresh(d.cases)).catch(() => setFresh([]))
    // コーディネーターから声がかかった相談(#212)。個人の支え手には空で返る
    apiFetch<{ nudges: ReceivedNudge[] }>(`/api/support/nudges?face=${face}`).then((d) => setReceived({ face: faceKey, nudges: d.nudges })).catch(() => setReceived(null))
    // 合う相談を知らせるメールの案内。読めなければ出さない
    apiFetch<{ matchable: boolean; email: boolean; regionsListed: boolean }>(`/api/support/match-mail?face=${face}`).then((d) => setMailSetup({ face: faceKey, ...d })).catch(() => setMailSetup(null))
    // コーディネーターの札に出す、担当の申し出のない相談の件数。読めなくても札は出す
    if (coordinator) apiFetch<{ counts: { mine: number } }>(`/api/support/coordinator?face=${face}`).then((d) => setWaiting({ face: faceKey, count: d.counts.mine })).catch(() => setWaiting(null))
  }, [faceKey, coordinator])
  // 応募した手伝いの募集(#242)があるか。1 件もない人には入口を出さない。募集を閉じたあとも、応募がある人は見て取り下げられる
  const applied = useApplied(faceKey === 'individual')

  // 声がかかった相談は上の欄に出すので、下の「あなたに合う相談」には重ねて出さない
  const nudges = received?.face === faceKey ? received.nudges : []
  const nudgedIds = new Set(nudges.map((n) => n.item.id))
  const visible = sortTalks((involved ?? []).filter((c) => !c.locked), 'SUPPORTER')
  // 関わっているのに、2段階認証がまだで中身を出せない相談。あることだけを伝える
  const lockedInvolved = (involved ?? []).some((c) => c.locked && (c.status === 'OPEN' || c.status === 'MATCHED'))
  const isTurn = (c: SupportCaseItem) => c.myOfferStatus === 'INVITED' || (c.status === 'MATCHED' && talkTurn(c.lastMessage, 'SUPPORTER') === 'mine')
  // 返事の目安を過ぎた相談を先に出す
  const turn = visible.filter(isTurn).sort((a, b) => Number(b.replyWait?.overdue ?? false) - Number(a.replyWait?.overdue ?? false))
  const others = visible.filter((c) => !isTurn(c))
  if (options.length === 0) {
    return (
      <>
        <Invitations answered={answered} setAnswered={setAnswered} />
        <Lead>{t('noFace')}</Lead>
        <ButtonLink href="/support/join" variant="night">{t('join')}</ButtonLink>
      </>
    )
  }
  if (!current || !involved || !fresh) return <Spinner />
  const face = current.key
  const name = current.kind === 'INDIVIDUAL' ? t('helloIndividual', { name: current.label }) : current.label
  const turnItems: TurnItem[] = turn.map((c) => {
    const href = supportCaseHref(c, face)
    if (c.myOfferStatus === 'INVITED' || !c.lastMessage) return { key: c.id, href, headline: titleOf(c), details: t('invitedToCase'), action: tCard('read') }
    const who = c.lastMessage.senderName
    // 日時は、返事を待っている最初のメッセージのもの(返事の目安は、そこから数える)
    const time = messageTime(c.replyWait?.since ?? c.lastMessage.at, locale)
    return {
      key: c.id, href, headline: titleOf(c), details: who ? t('messageFrom', { name: who, time }) : t('messageOnly', { time }),
      action: who ? t('replyTo', { name: who }) : t('reply'), notice: c.replyWait?.overdue ? t('overdue') : c.newLead ? t('newLead') : undefined,
    }
  })
  const candidates = fresh.filter((c) => !nudgedIds.has(c.id))
  const hero = turnItems.length === 0 && nudges.length === 0 ? candidates[0] ?? null : null
  const forYou = candidates.filter((c) => c !== hero).slice(0, 3)
  const guide = mailSetup?.face === faceKey ? matchMailGuide(current, mailSetup) : null
  // 契約のない団体(コーディネーターの契約だけの団体の、確認待ち・終わったあと)には、新しい相談が見えないので出さない
  const seesNew = !(pendingOrg && current.contractOnly)
  // 審査中の団体と、コーディネーターの契約だけの団体(確認待ち・終わった・申し込んでいない)で、次に起きることが違う
  const pendingNote = !pendingOrg ? null
    : !current.contractOnly ? t('appliedNote')
      : current.contractRequested ? tCoordinator('home.requested')
        : current.contractStartsOn ? tCoordinator('home.upcoming', { date: dayText(current.contractStartsOn, locale) })
          : current.contractEnded ? tCoordinator('home.ended') : null
  const canApply = applicationsOpen && pendingOrg && current.contractOnly && !current.contractRequested && !current.contractStartsOn
  return (
    <>
      {turnItems.length > 0 && <TurnBand label={t('yourTurn', { count: turnItems.length })} who={name} items={turnItems} />}
      {turn.some((c) => c.replyWait) && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('replyGuideTitle')}</SectionLabel>
          <p className="m-0 text-body leading-[1.7]">{t('replyGuide')}</p>
        </section>
      )}
      {hero && <CaseHero item={hero} face={face} />}
      {lockedInvolved && <Rows><EntryRow href="/me">{t('lockedInvolved')}</EntryRow></Rows>}
      <Invitations answered={answered} setAnswered={setAnswered} />
      <FacePicker options={options} current={current} onChoose={choose} />
      {turnItems.length === 0 && (
        <div className="flex flex-col gap-1">
          <Heading level={2}>{name}</Heading>
          <Facts>
            <span>{current.kind === 'INDIVIDUAL' ? t('individual') : t('organization')}</span>
            {current.kind === 'ORGANIZATION' && !current.contractOnly && (current.vetted ? <Chip color="leaf">{t('approved')}</Chip> : <Chip>{t('applied')}</Chip>)}
            {current.coordinator ? <Chip color="leaf">{tCoordinator('home.underContract')}</Chip> : current.contractEnded && !current.contractStartsOn && <Chip>{tCoordinator('home.endedChip')}</Chip>}
          </Facts>
        </div>
      )}
      {(pendingNote || canApply) && (
        <Card className="flex flex-col gap-2 p-4">
          {pendingNote && <Lead>{pendingNote}</Lead>}
          {canApply && <ButtonLink href="/support/join/coordinator" variant="quiet" className="self-start">{tCoordinator('toApply')}</ButtonLink>}
        </Card>
      )}
      {nudges.length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <SectionLabel>{tCoordinator('home.nudged')}</SectionLabel>
            <Tip label={tCoordinator('list.tipLabel')}>{tCoordinator('home.nudgedNote')}</Tip>
          </div>
          {nudges.map((n) => (
            // 相談と伝言を 1 つの面に入れ、どの相談への伝言かを見せる(12/22 代表の Staging の意見 ①)
            <div key={`${n.item.id}${n.at}`} className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
              <p className="m-0 flex flex-col text-body leading-[1.7]">
                <span className="text-note text-mist">{tCoordinator('home.nudgedFrom', { name: n.from })}</span>
                {n.message && <span className="whitespace-pre-wrap">{n.message}</span>}
              </p>
              <div className="flex flex-col gap-1 border-t border-line pt-4">
                <Heading level={3} className="text-balance">{n.item.locked ? tCard('locked') : titleOf(n.item)}</Heading>
                {n.item.locked ? <span className="text-note text-mist">{tCard('lockedNote')}</span> : (
                  <Facts>
                    <CaseFacts item={n.item} />
                    {n.item.regionCode && <span>{regionText(n.item, locale)}</span>}
                    <span>{waitingText(waitingLabel(n.item.waitingHours))}</span>
                  </Facts>
                )}
              </div>
              {!n.item.locked && <ButtonLink href={supportCaseHref(n.item, face)} variant="night">{tCard('read')}</ButtonLink>}
            </div>
          ))}
        </section>
      )}
      {others.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionLabel>{t('involved')}</SectionLabel>
          <Rows>
            {others.map((c) => (
              <TalkRow key={c.id} href={supportCaseHref(c, face)} title={titleOf(c)} sub={c.subjectName} last={c.lastMessage} viewer="SUPPORTER" resolved={c.status === 'RESOLVED'} news={c.newLead ? t('newLead') : undefined} titleOnly={c.consulteeWithdrawn} />
            ))}
          </Rows>
        </section>
      )}
      {seesNew && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <SectionLabel>{t('forYou')}</SectionLabel>
            <Tip label={t('forYouTipLabel')}>{t('forYouTip')}</Tip>
            <Link href="/support/find" className="ml-auto inline-flex min-h-[44px] items-center text-body text-night underline underline-offset-4">{t('findMore')}</Link>
          </div>
          {forYou.length > 0 ? <Rows>{forYou.map((c) => <CaseRow key={c.id} item={c} face={face} />)}</Rows>
            : !hero && (guide === null || guide === 'EMAIL') && <p className="m-0 text-body text-mist">{pendingOrg ? t('noneUntilApproved') : t('noneForYou')}</p>}
          {guide === 'ASK_ADMIN' && <p className="m-0 text-body text-mist">{t('matchAskAdmin')}</p>}
          {guide === 'AREAS' && <Rows>{current.kind === 'INDIVIDUAL' ? <EntryRow href="/support/profile">{t('matchSkills')}</EntryRow> : <EntryRow href={`/support/org/${current.organizationId}`}>{t('matchAreas')}</EntryRow>}</Rows>}
          {guide === 'EMAIL' && <Rows><EntryRow href="/me">{t('matchByEmail')}</EntryRow></Rows>}
        </section>
      )}
      <Rows>
        {coordinator && (
          <EntryRow href={coordinatorHref('', face)}>{waiting?.face === faceKey ? tCoordinator('home.waiting', { count: waiting.count }) : tCoordinator('home.card')}</EntryRow>
        )}
        <EntryRow href="/support/contributions">{t('contributions')}</EntryRow>
        {current.kind === 'INDIVIDUAL' && applied && <EntryRow href="/support/applications">{tRecruit('mine.title')}</EntryRow>}
        {current.kind === 'ORGANIZATION' && recruitmentsOpen && current.vetted && <EntryRow href={`/support/org/${current.organizationId}/recruitments`}>{tRecruit('title')}</EntryRow>}
        {current.kind === 'INDIVIDUAL' && <EntryRow href="/support/profile">{tProfile('title')}</EntryRow>}
        {current.kind === 'ORGANIZATION' && <EntryRow href={`/support/org/${current.organizationId}`}>{t('orgPage')}</EntryRow>}
        {/* 代理の登録は承認された団体だけ(API も断る)。審査中は押せない形で出し、いつ使えるかを書く(11/11 代表の Staging メモ 3) */}
        {current.kind === 'ORGANIZATION' && (pendingOrg ? (
          <li className="flex min-h-[56px] flex-col justify-center py-2 text-mist">
            <span className="text-body">{t('proxy')}</span>
            <span className="text-note">{current.contractOnly ? tCoordinator('home.proxyUnderContract') : t('proxyAfterInterview')}</span>
          </li>
        ) : <EntryRow href={`/support/proxy?face=${encodeURIComponent(face)}`}>{t('proxy')}</EntryRow>)}
      </Rows>
    </>
  )
}

export default function SupportHomePage() {
  return (
    <RequireMe>
      {() => (
        <AppFrame tone="support">
          <Home />
        </AppFrame>
      )}
    </RequireMe>
  )
}
