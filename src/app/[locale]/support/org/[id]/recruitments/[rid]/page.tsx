'use client'

// 支える｜手伝いの募集に応募した人(#242)。返事・やりとり・来てくれたかの確定はメンバー全員、締め切り・編集・中止は管理者だけ。
// 出すのは応募の写し(本人が選んだ項目)だけ。名前がない人は退会した人
import { use, useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { usePrivateImages } from '@/lib/client/usePrivateImages'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Button, Chip, Disclosure, ErrorNote, Facts, Heading, Lead, MoreMenu, Opened, Rows, SectionLabel, Spinner } from '@/components/app/ui'
import { RecruitmentFacts, FactTable, useCopyRows, useWhenText } from '@/components/support/recruit'
import { teamApi, TeamPage, teamPage, useTeamError } from '@/components/support/recruitTeam'
import { FacePhoto } from '@/components/supporters/FacePhoto'
import type { Applicant, RecruitmentItem } from '@/lib/server/recruitments'

type Action = 'CONFIRM' | 'DECLINE' | 'CANCEL' | 'ATTENDED' | 'ABSENT'
// 取り消せない操作。押したあとに 1 度聞く
type Final = Exclude<Action, 'CONFIRM'>
const photoPath = (applicationId: string) => `/api/support/recruit-applications/${applicationId}/photo`

// talkHref: やりとりの画面 / canSettle: 来てくれた・来なかったを確定できる / canCancel: 決めた参加を取り消せる(手伝いの日まで)
function Person({ a, photo, busy, talkHref, canSettle, canCancel, onAct }: { a: Applicant; photo: string | undefined; busy: boolean; talkHref: string; canSettle: boolean; canCancel: boolean; onAct: (action: Action) => Promise<void> }) {
  const t = useTranslations('support.recruit')
  const copyRows = useCopyRows()
  const [asking, setAsking] = useState<Final | null>(null)
  const name = a.name === null ? t('team.withdrawn') : t('team.person', { name: a.name })
  const ask = (action: Final, text: string, variant: 'night' | 'outline' | 'quiet') => <Button variant={variant} className={variant === 'quiet' ? 'self-start' : undefined} disabled={busy} aria-label={`${name}: ${text}`} onClick={() => setAsking(action)}>{text}</Button>
  const talk = <ButtonLink href={talkHref} variant={canSettle ? 'quiet' : 'outline'} className={canSettle ? 'self-start' : undefined}>{t('team.openTalk')}</ButtonLink>
  const rows = a.copy ? copyRows(a.copy).filter(([, v]) => v !== null) : []
  return (
    <li className="flex flex-col gap-4 py-4">
      <div className="flex items-center gap-4">
        <FacePhoto src={photo} size="md" />
        <Heading level={3} sentence className="wrap-anywhere">{name}</Heading>
      </div>
      {rows.length > 0 && <FactTable rows={rows} />}
      {asking && (
        <Opened label={t(`team.ask.${asking}.title`)} className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <p className="m-0 text-body leading-[1.7]">{t(`team.ask.${asking}.note`)}</p>
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" disabled={busy} onClick={() => setAsking(null)}>{t('back')}</Button>
            <Button variant={asking === 'ATTENDED' ? 'night' : 'danger'} disabled={busy} onClick={() => void onAct(asking)}>{t(`team.ask.${asking}.do`)}</Button>
          </div>
        </Opened>
      )}
      {!asking && a.status === 'APPLIED' && (
        <div className="grid grid-cols-2 gap-4">
          <Button disabled={busy} aria-label={`${name}: ${t('team.confirm')}`} onClick={() => void onAct('CONFIRM')}>{t('team.confirm')}</Button>
          {ask('DECLINE', t('team.decline'), 'outline')}
        </div>
      )}
      {!asking && a.status === 'CONFIRMED' && (
        <>
          {canSettle && <div className="grid grid-cols-2 gap-4">{ask('ATTENDED', t('team.attended'), 'night')}{ask('ABSENT', t('team.absent'), 'outline')}</div>}
          {talk}
          {canCancel && ask('CANCEL', t('team.remove'), 'quiet')}
        </>
      )}
      {(a.status === 'ATTENDED' || a.status === 'ABSENT') && (
        <>
          <Facts>{a.status === 'ATTENDED' ? <Chip color="leaf">{t('team.attended')}</Chip> : <span>{t('team.absent')}</span>}</Facts>
          {a.name !== null && talk}
        </>
      )}
    </li>
  )
}

function Applicants({ id, rid }: { id: string; rid: string }) {
  const t = useTranslations('support.recruit')
  const whenText = useWhenText()
  const teamError = useTeamError()
  const load = useCallback(() => apiFetch<{ canManage: boolean; closedByHand: boolean; canSettle: boolean; erased: boolean; recruitment: RecruitmentItem; applicants: Applicant[] }>(teamApi(id, `/${rid}`)), [id, rid])
  const { data, error: loadError, reload } = useLoad(load)
  const photos = usePrivateImages((data?.applicants ?? []).filter((a) => a.photo).map((a) => photoPath(a.id)))
  const [cancelling, setCancelling] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!data) return loadError ? <ErrorNote>{loadError instanceof ApiError && loadError.status === 404 ? t('notFound') : t('loadFailed')}</ErrorNote> : <Spinner />
  const { recruitment: r, applicants } = data
  const patch = async (path: string, action: string) => {
    setBusy(true)
    setError(null)
    // 断られたときも読み直す(ほかのメンバーや本人が、先に状態を変えていることがある)
    await apiFetch(teamApi(id, `/${rid}${path}`), { method: 'PATCH', json: { action } }).catch((e: unknown) => setError(teamError(e)))
    await reload()
    setBusy(false)
  }
  const over = r.phase === 'CANCELLED' || r.phase === 'FINISHED'
  const waiting = applicants.filter((a) => a.status === 'APPLIED')
  const confirmed = applicants.filter((a) => a.status === 'CONFIRMED' || a.status === 'ATTENDED' || a.status === 'ABSENT')
  const gone = applicants.filter((a) => a.status === 'CANCELLED')
  // 状態が変わった人は、開いていた確かめを残さない(key に状態を入れる)
  const people = (list: Applicant[]) => <Rows>{list.map((a) => <Person key={a.id + a.status} a={a} photo={photos.get(photoPath(a.id))} busy={busy} talkHref={teamPage(id, `/${rid}/applications/${a.id}`)} canSettle={data.canSettle} canCancel={!over} onAct={(action) => patch(`/applications/${a.id}`, action)} />)}</Rows>
  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Heading sentence size={2} className="min-w-0 flex-1 wrap-anywhere">{r.title}</Heading>
          {data.canManage && !over && (
            <MoreMenu label={t('team.menu')}>
              <ButtonLink href={teamPage(id, `/${rid}/edit`)} variant="quiet">{t('team.edit')}</ButtonLink>
              {data.closedByHand ? <Button variant="quiet" disabled={busy} onClick={() => void patch('', 'REOPEN')}>{t('team.reopen')}</Button> : <Button variant="quiet" disabled={busy} onClick={() => void patch('', 'CLOSE')}>{t('team.close')}</Button>}
              <Button variant="quiet" onClick={() => setCancelling(true)}>{t('team.cancel')}</Button>
            </MoreMenu>
          )}
        </div>
        <span className="text-body">{whenText(r)}</span>
        <Facts><span>{t(`phase.${r.phase}`)}</span><span>{t('team.decided', { capacity: r.capacity, count: r.taken })}</span></Facts>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {cancelling && (
        <Opened label={t('team.cancel')} className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <p className="m-0 text-body leading-[1.7]">{t('team.cancelNote')}</p>
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" disabled={busy} onClick={() => setCancelling(false)}>{t('back')}</Button>
            <Button variant="danger" disabled={busy} onClick={() => { setCancelling(false); void patch('', 'CANCEL') }}>{t('team.cancelDo')}</Button>
          </div>
        </Opened>
      )}
      {data.erased && <Lead>{t('team.erased')}</Lead>}
      {r.phase !== 'CANCELLED' && !data.erased && (
        <section className="flex flex-col gap-4">
          <SectionLabel>{t('team.waiting', { count: waiting.length })}</SectionLabel>
          {waiting.length > 0 && people(waiting)}
        </section>
      )}
      {confirmed.length > 0 && <section className="flex flex-col gap-4"><SectionLabel>{t('team.confirmed', { count: confirmed.length })}</SectionLabel>{people(confirmed)}</section>}
      {gone.length > 0 && (
        <section className="flex flex-col gap-4">
          <SectionLabel>{t('team.gone')}</SectionLabel>
          <Rows>{gone.map((a) => <li key={a.id} className="wrap-anywhere py-4 text-body">{a.name === null ? t('team.withdrawn') : t('team.person', { name: a.name })}</li>)}</Rows>
        </section>
      )}
      {waiting.length + confirmed.length > 0 && <Lead>{t('team.useOnly')}</Lead>}
      <div className="border-y border-line"><Disclosure title={t('team.content')}><RecruitmentFacts r={r} /></Disclosure></div>
    </>
  )
}

export default function ApplicantsPage({ params }: { params: Promise<{ id: string; rid: string }> }) {
  const { id, rid } = use(params)
  const t = useTranslations('support.recruit')
  return <TeamPage back={{ href: teamPage(id), text: t('title') }}><Applicants id={id} rid={rid} /></TeamPage>
}
