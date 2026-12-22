'use client'

// 支える｜ホーム(盤 20): 一番上に「あなたの番」(返す番のやりとり・招かれた相談)、あなたに合う新しい相談(画面の見直し 所見 7)
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Card, Chip, Heading, Lead, SectionLabel, Tip } from '@/components/app/ui'
import { CaseCard } from '@/components/support/CaseCard'
import { FacePicker, useFace } from '@/components/support/useFace'
import { useSupportCaseTitle } from '@/components/support/caseText'
import { Invitations } from '@/components/support/Invitations'
import { TalkRow } from '@/components/thread/TalkRow'
import { sortTalks, talkTurn } from '@/lib/domain/talk'
import { coordinatorHref } from '@/components/coordinator/CoordinatorPage'
import { dayText } from '@/components/coordinator/parts'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import type { ReceivedNudge } from '@/lib/server/coordinator'

function Home() {
  const t = useTranslations('support.home')
  const locale = useLocale()
  const tCoordinator = useTranslations('support.coordinator')
  const titleOf = useSupportCaseTitle()
  const { options, current, choose } = useFace()
  const [involved, setInvolved] = useState<SupportCaseItem[] | null>(null)
  const [fresh, setFresh] = useState<SupportCaseItem[] | null>(null)
  // どの立場の声かけかと一緒に持つ(立場を切り替えたら、前の団体の分を出さない)
  const [received, setReceived] = useState<{ face: string; nudges: ReceivedNudge[] } | null>(null)
  const [waiting, setWaiting] = useState<{ face: string; count: number } | null>(null)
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
    // コーディネーターの札に出す、担当の申し出のない相談の件数。読めなくても札は出す
    if (coordinator) apiFetch<{ counts: { mine: number } }>(`/api/support/coordinator?face=${face}`).then((d) => setWaiting({ face: faceKey, count: d.counts.mine })).catch(() => setWaiting(null))
  }, [faceKey, coordinator])

  // 声がかかった相談は上の欄に出すので、下の「あなたに合う相談」には重ねて出さない
  const nudges = received?.face === faceKey ? received.nudges : []
  const nudgedIds = new Set(nudges.map((n) => n.item.id))
  const forYou = (fresh ?? []).filter((c) => !nudgedIds.has(c.id)).slice(0, 3)
  const visible = sortTalks((involved ?? []).filter((c) => !c.locked), 'SUPPORTER')
  const isTurn = (c: SupportCaseItem) => c.myOfferStatus === 'INVITED' || (c.status === 'MATCHED' && talkTurn(c.lastMessage, 'SUPPORTER') === 'mine')
  const turn = visible.filter(isTurn)
  const others = visible.filter((c) => !isTurn(c))
  if (options.length === 0) {
    return (
      <>
      <Invitations />
      <Card tone="support" className="flex flex-col gap-3 p-4">
        <Lead>{t('noFace')}</Lead>
        <Link href="/support/join" className="text-t15 font-bold text-night">{t('join')}</Link>
      </Card>
      </>
    )
  }
  return (
    <>
      <Invitations />
      <FacePicker options={options} current={current} onChoose={choose} />
      {current && (
        <div className="flex flex-col gap-1">
          <Heading level={2}>{current.kind === 'INDIVIDUAL' ? t('helloIndividual', { name: current.label }) : current.label}</Heading>
          <span className="flex flex-wrap gap-1">
            <Chip color={current.kind === 'INDIVIDUAL' ? 'dawn' : 'steel'}>{current.kind === 'INDIVIDUAL' ? t('individual') : t('organization')}</Chip>
            {current.kind === 'ORGANIZATION' && !current.contractOnly && (current.vetted ? <Chip color="leaf">{t('approved')}</Chip> : <Chip color="outline">{t('applied')}</Chip>)}
            {current.coordinator ? <Chip color="leaf">{tCoordinator('home.underContract')}</Chip> : current.contractEnded && !current.contractStartsOn && <Chip color="outline">{tCoordinator('home.endedChip')}</Chip>}
          </span>
        </div>
      )}
      {current && pendingOrg && (
        <Card tone="support" className="flex flex-col gap-2 p-4">
          {/* 審査中の団体と、コーディネーターの契約だけの団体(確認待ち・終わった・申し込んでいない)で、次に起きることが違う */}
          {!current.contractOnly ? <Lead>{t('appliedNote')}</Lead>
            : current.contractRequested ? <Lead>{tCoordinator('home.requested')}</Lead>
              : current.contractStartsOn ? <Lead>{tCoordinator('home.upcoming', { date: dayText(current.contractStartsOn, locale) })}</Lead>
              : current.contractEnded ? <Lead>{tCoordinator('home.ended')}</Lead> : null}
          {current.contractOnly && !current.contractRequested && !current.contractStartsOn && <Link href="/support/join/coordinator" className="text-t14 font-bold text-night">{tCoordinator('toApply')}</Link>}
        </Card>
      )}
      {coordinator && (
        <Link href={coordinatorHref('', faceKey ?? '')} className="flex min-h-[56px] items-center justify-between gap-3 rounded-tool bg-night px-4 py-2 text-t15 font-bold text-white no-underline">
          <span className="flex flex-wrap items-baseline gap-x-3">
            {tCoordinator('home.card')}
            {waiting?.face === faceKey && <span className="text-t13_5">{tCoordinator('home.waiting', { count: waiting.count })}</span>}
          </span>
          <span aria-hidden>›</span>
        </Link>
      )}
      {turn.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('yourTurn', { count: turn.length })}</SectionLabel>
          {turn.map((c) => (
            <TalkRow key={c.id} href={`/support/cases/${c.id}?face=${encodeURIComponent(current?.key ?? '')}`} title={titleOf(c)} sub={c.myOfferStatus === 'INVITED' ? t('invitedToCase') : c.subjectName} last={c.lastMessage} viewer="SUPPORTER" />
          ))}
        </section>
      )}
      {nudges.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{tCoordinator('home.nudged', { count: nudges.length })}</SectionLabel>
          <span className="px-1 text-t12_5 text-ink-soft">{tCoordinator('home.nudgedNote')}</span>
          {nudges.map((n) => (
            // 相談と伝言を 1 つの枠に入れ、どの相談への伝言かを見せる(12/22 代表の Staging の意見 ①)
            <div key={`${n.item.id}${n.at}`} className="flex flex-col gap-2 rounded-soft bg-tomoshibi-soft p-2">
              <CaseCard item={n.item} face={current?.key ?? ''} />
              <div className="flex flex-col gap-0.5 px-1.5 pb-1">
                <span className="text-t12_5 font-bold">{tCoordinator('home.nudgedFrom', { name: n.from })}</span>
                {n.message && <span className="whitespace-pre-wrap text-t13 leading-[1.7]">{n.message}</span>}
              </div>
            </div>
          ))}
        </section>
      )}
      {others.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('involved')}</SectionLabel>
          {others.map((c) => (
            <TalkRow key={c.id} href={`/support/cases/${c.id}?face=${encodeURIComponent(current?.key ?? '')}`} title={titleOf(c)} sub={c.subjectName} last={c.lastMessage} viewer="SUPPORTER" resolved={c.status === 'RESOLVED'} />
          ))}
        </section>
      )}
      {/* 契約のない団体(コーディネーターの契約だけの団体の、確認待ち・終わったあと)には、新しい相談が見えないので出さない */}
      {!(pendingOrg && current?.contractOnly) && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <SectionLabel>{t('forYou')}</SectionLabel>
            <Tip label={t('forYouTipLabel')}>{t('forYouTip')}</Tip>
          </div>
          {fresh && forYou.length === 0 && <p className="m-0 px-1 text-t13 text-mist">{pendingOrg ? t('noneUntilApproved') : t('noneForYou')}</p>}
          {forYou.map((c) => <CaseCard key={c.id} item={c} face={current?.key ?? ""} />)}
          {/* 一覧への入口は、文字だけのリンクでなくボタンで出す(11/13 代表の Staging メモ 9) */}
          <Link href="/support/find" className="flex min-h-[52px] items-center justify-center gap-2 rounded-tool bg-night px-4 text-t15 font-bold btn-track text-white no-underline">
            {t('findMore')}<span aria-hidden>›</span>
          </Link>
        </section>
      )}
      <Link href="/support/contributions" className="no-underline">
        <Card tone="support" className="flex items-center justify-between p-4 text-ink">
          <span className="text-t14_5 font-bold">{t('contributions')}</span><span aria-hidden>›</span>
        </Card>
      </Link>
      {current?.kind === 'ORGANIZATION' && (
        <div className="grid grid-cols-2 gap-2">
          {/* 代理の登録は承認された団体だけ(API も断る)。審査中は押せない形で出し、いつ使えるかを書く(11/11 代表の Staging メモ 3) */}
          {pendingOrg ? (
            <Card tone="support" aria-disabled className="flex flex-col gap-0.5 p-3 text-center opacity-60">
              <span className="text-t13_5 font-bold btn-track text-ink">{t('proxy')}</span>
              <span className="text-t11_5 text-ink-soft">{current.contractOnly ? tCoordinator('home.proxyUnderContract') : t('proxyAfterInterview')}</span>
            </Card>
          ) : (
            <Link href={`/support/proxy?face=${encodeURIComponent(current.key)}`} className="no-underline"><Card tone="support" className="p-3 text-center text-t13_5 font-bold btn-track text-ink">{t('proxy')}</Card></Link>
          )}
          <Link href={`/support/org/${current.organizationId}`} className="no-underline"><Card tone="support" className="p-3 text-center text-t13_5 font-bold btn-track text-ink">{t('orgPage')}</Card></Link>
        </div>
      )}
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
