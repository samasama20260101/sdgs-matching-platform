'use client'

// コーディネーターの画面「相談」(#212): 24 時間たっても支え手からの申し出がない相談を、担当に合う順に出す。
// 下に、声をかけた相談のその後と、招待から申し込んだ団体を畳んで置く。
// パソコンの幅では、一覧の右に選んだ相談の中身とつなぎ先を並べ、画面を移らずに続けて声をかけられるようにする
import { useCallback, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useDesk } from '@/lib/client/useDesk'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { LineIcon } from '@/components/app/LineIcon'
import { Button, Chip, cx, ErrorNote, Facts, Lead, SelectField, Spinner } from '@/components/app/ui'
import { CaseDetail } from '@/components/coordinator/CaseDetail'
import { CoordinatorBar, coordinatorHref, CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { CaseFacts } from '@/components/support/CaseRow'
import { regionText, useSupportCaseTitle, WaitingNumber } from '@/components/support/caseText'
import type { FaceOption } from '@/components/support/useFace'
import { waitingLabel } from '@/lib/domain/schedule'
import type { CoordinatorScope, ScopeCounts } from '@/lib/domain/coordinator'
import type { CoordinatorCaseItem, NudgedCase } from '@/lib/server/coordinator'
import type { InvitedOrg } from '@/lib/server/coordinatorInvites'
import { ButtonLink } from '@/components/app/ButtonLink'

// 一覧の段の左右の余白。スマホでは画面の余白、パソコンでは段の中の余白になる
const PAD = 'px-6 max-[22.5rem]:px-4'

type Payload = {
  teams: { id: string; name: string | null }[]
  teamId: string
  hasRegion: boolean
  hasArea: boolean
  counts: ScopeCounts
  cases: CoordinatorCaseItem[]
  // 2段階認証がまだで伏せている相談の数(担当や切り替えによらない)
  lockedCount: number
  hasMore: boolean
  nextOffset: number
  nudged: NudgedCase[]
}

function CaseRowBody({ item, selected }: { item: CoordinatorCaseItem; selected: boolean }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  const m = item.match
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className={cx('text-body leading-[1.6] text-pretty', selected ? 'font-bold' : 'max-desk:font-bold')}>{titleOf(item)}</span>
        <Facts>
          <CaseFacts item={item} />
          {item.regionCode && <span>{regionText(item, locale)}</span>}
          {item.nudges > 0 && <span>{t('list.nudges', { count: item.nudges })}</span>}
        </Facts>
        {m && (m.area || m.region) && <span className="text-note text-leaf-ink">{m.area && m.region ? t('list.match.both') : m.area ? t('list.match.area') : t('list.match.region')}</span>}
      </span>
      <WaitingNumber wait={waitingLabel(item.waitingHours)} className="min-w-12 text-right" />
    </>
  )
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-b border-line">
      <summary className={cx('flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 text-body [&::-webkit-details-marker]:hidden', PAD)}>
        {title}<LineIcon name="down" size={20} className="shrink-0 group-open:rotate-180" />
      </summary>
      <ul className={cx('m-0 flex list-none flex-col p-0 pb-2', PAD)}>{children}</ul>
    </details>
  )
}

function NudgedRow({ item, face }: { item: NudgedCase; face: string }) {
  const t = useTranslations('support.coordinator.list')
  const tCard = useTranslations('support.card')
  if (item.consulteeWithdrawn) return <li className="border-t border-line py-4 text-body leading-[1.6]">{tCard('consulteeWithdrawn')}</li>
  const body = (
    <>
      <span className="text-body leading-[1.6]">{item.locked ? t('locked') : item.title ?? item.displayId}</span>
      <Facts>
        <Chip color={item.state === 'waiting' || item.state === 'closed' ? 'steel' : 'leaf'}>{t(`state.${item.state}`)}</Chip>
        {item.byNudged && <span>{t('byNudged')}</span>}
      </Facts>
    </>
  )
  const className = 'flex flex-col gap-1 border-t border-line py-4 text-ink no-underline'
  // 受付が続いている相談だけ開ける(支援中・終わった相談の中身は、支えている団体だけが読める)
  const open = item.title !== null && (item.state === 'waiting' || item.state === 'offered')
  return <li>{open ? <Link href={coordinatorHref(`/cases/${item.id}`, face)} className={className}>{body}</Link> : <span className={className}>{body}</span>}</li>
}

function CaseList({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const tCase = useTranslations('support.case')
  const tFind = useTranslations('support.find')
  const desk = useDesk()
  const [picked, setPicked] = useState<string | null>(null)
  const [team, setTeam] = useState<string | null>(null)
  const [scope, setScope] = useState<CoordinatorScope>('mine')
  const query = useCallback((offset: number) => {
    const q = new URLSearchParams({ face: face.key, scope })
    if (team) q.set('team', team)
    if (offset > 0) q.set('offset', String(offset))
    return `/api/support/coordinator?${q}`
  }, [face.key, team, scope])
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<Payload>(query(0)), [query]))
  const { data: invited } = useLoad(useCallback(() => apiFetch<{ organizations: InvitedOrg[] }>(`/api/support/coordinator/invites?face=${encodeURIComponent(face.key)}`), [face.key]))
  // 「もっと見る」で足した分は、どの条件の続きかと一緒に持つ(条件を替えたら使わない)
  const [extra, setExtra] = useState<{ of: string; cases: CoordinatorCaseItem[]; hasMore: boolean; nextOffset: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  if (!data) return <><CoordinatorBar tab="cases" face={face} />{error ? <div className={cx('py-6', PAD)}><ErrorNote>{t('loadFailed')}</ErrorNote></div> : <Spinner />}</>
  const added = extra?.of === query(0) ? extra : null
  const tail = added ?? data
  const more = async () => {
    setBusy(true)
    setMoreFailed(false)
    try {
      const d = await apiFetch<Payload>(query(tail.nextOffset))
      setExtra({ of: query(0), cases: [...(added?.cases ?? []), ...d.cases], hasMore: d.hasMore, nextOffset: d.nextOffset })
    } catch {
      setMoreFailed(true)
    } finally {
      setBusy(false)
    }
  }
  // 地域と社会課題の両方を担当するときだけ、片方ずつの切り替えを出す(片方だけなら「担当」と同じになる)
  const scopes: CoordinatorScope[] = data.hasRegion && data.hasArea ? ['mine', 'region', 'area', 'all'] : ['mine', 'all']
  const shown = [...data.cases, ...(added?.cases ?? [])]
  // パソコンでは、選んだ相談(まだ選んでいないか、一覧から消えたら先頭)を右に出す
  const locked = data.lockedCount
  const selected = desk ? shown.find((c) => c.id === picked) ?? shown[0] ?? null : null
  const rowClass = cx('flex w-full items-start gap-4 border-b border-line py-4 text-left text-ink no-underline', PAD)
  return (
    <>
      <CoordinatorBar tab="cases" face={face} tools={data.teams.length > 1 && (
        <label className="flex w-full items-center gap-4 text-body text-mist desk:w-auto">
          {t('list.team')}
          <SelectField hideLabel label={t('list.team')} value={data.teamId} onChange={(e) => { setTeam(e.target.value); setScope('mine') }} className="flex-1">
            {data.teams.map((x) => <option key={x.id} value={x.id}>{x.name ?? t('wholeOrg')}</option>)}
          </SelectField>
        </label>
      )} />
      <div className="grid grid-cols-1 desk:min-h-[calc(100dvh-121px)] desk:grid-cols-[344px_minmax(0,1fr)]">
        <section aria-label={t('list.cases')} className="flex min-w-0 flex-col desk:border-r desk:border-line desk:bg-kinari">
          <div className={cx('flex flex-col gap-2 border-b border-line pb-4 pt-6 max-desk:bg-kinari', PAD)}>
            <SelectField hideLabel label={t('list.scopeLabel')} value={scope} onChange={(e) => setScope(scopes.find((s) => s === e.target.value) ?? 'mine')}>
              {scopes.map((s) => <option key={s} value={s}>{t(`list.scope.${s}`, { count: data.counts[s] })}</option>)}
            </SelectField>
            <span className="text-note text-mist">{t('list.lead')}</span>
          </div>
          {error !== null && <div className={cx('py-4', PAD)}><ErrorNote>{t('loadFailed')}</ErrorNote></div>}
          {shown.length === 0 && <p className={cx('m-0 border-b border-line py-6 text-body text-mist', PAD)}>{t('list.none')}</p>}
          <ul className="m-0 flex list-none flex-col p-0">
            {shown.map((c) => (
              <li key={c.id}>
                {desk ? (
                  <button type="button" aria-current={c.id === selected?.id ? 'true' : undefined} onClick={() => setPicked(c.id)} className={cx(rowClass, c.id === selected?.id ? 'bg-paper' : 'hover:bg-kinari-deep')}>
                    <CaseRowBody item={c} selected={c.id === selected?.id} />
                  </button>
                ) : (
                  <Link href={coordinatorHref(`/cases/${c.id}`, face.key)} className={rowClass}><CaseRowBody item={c} selected={false} /></Link>
                )}
              </li>
            ))}
          </ul>
          {tail.hasMore && <div className={cx('border-b border-line py-4', PAD)}><Button variant="outline" disabled={busy} onClick={() => void more()} className="w-full">{t('list.more')}</Button></div>}
          {moreFailed && <div className={cx('py-4', PAD)}><ErrorNote>{t('loadFailed')}</ErrorNote></div>}
          {locked > 0 && (
            <div className={cx('flex flex-col items-start border-b border-line pb-2 pt-4', PAD)}>
              <span className="text-body">{t('list.lockedCount', { count: locked })}</span>
              <ButtonLink href="/me" variant="quiet">{tFind('lockedLink')}</ButtonLink>
            </div>
          )}
          {data.nudged.length > 0 && (
            <Fold title={t('list.nudged', { count: data.nudged.length })}>
              {data.nudged.map((n) => <NudgedRow key={n.id} item={n} face={face.key} />)}
            </Fold>
          )}
          {invited && invited.organizations.length > 0 && (
            <Fold title={t('list.invited', { count: invited.organizations.length })}>
              {invited.organizations.map((o) => (
                <li key={`${o.name}${o.at}`} className="flex items-baseline justify-between gap-4 border-t border-line py-4">
                  <span className="text-body">{o.name}</span>
                  {o.state && <Chip color={o.state === 'APPROVED' ? 'leaf' : 'steel'} className="shrink-0">{o.state === 'APPROVED' ? t('list.invitedApproved') : t('list.invitedPending')}</Chip>}
                </li>
              ))}
            </Fold>
          )}
        </section>
        {/* 一覧を下まで送っても、中身が見えたままにする */}
        {desk && (shown.length > 0 || locked > 0) && (
          <section aria-label={t('list.selected')} key={selected?.id ?? 'locked'} className="sticky top-0 max-h-dvh min-w-0 self-start overflow-y-auto">
            {selected
              ? <CaseDetail id={selected.id} face={face} onAsked={reload} />
              : <div className="p-8"><Lead>{tCase('lockedBody')}</Lead></div>}
          </section>
        )}
      </div>
    </>
  )
}

export default function CoordinatorCasesPage() {
  return <CoordinatorPage full>{(face) => <CaseList face={face} />}</CoordinatorPage>
}
