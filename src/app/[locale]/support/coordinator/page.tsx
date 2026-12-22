'use client'

// コーディネーターの画面「相談」(#212): 24 時間たっても支え手からの申し出がない相談を、担当に合う順に出す。
// 下に、声をかけた相談のその後と、招待から申し込んだ団体を畳んで置く。
// パソコンの幅では、一覧の右に選んだ相談の中身とつなぎ先を並べ、画面を移らずに続けて声をかけられるようにする
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useDesk } from '@/lib/client/useDesk'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { Button, Card, Chip, cx, ErrorNote, Lead, SectionLabel, Spinner } from '@/components/app/ui'
import { CaseDetail } from '@/components/coordinator/CaseDetail'
import { coordinatorHref, CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { GoalChip, SelectField } from '@/components/coordinator/parts'
import { regionText, useSupportCaseTitle, WaitingText } from '@/components/support/caseText'
import type { FaceOption } from '@/components/support/useFace'
import { waitingLabel } from '@/lib/domain/schedule'
import type { CoordinatorScope, ScopeCounts } from '@/lib/domain/coordinator'
import type { CoordinatorCaseItem, NudgedCase } from '@/lib/server/coordinator'
import type { InvitedOrg } from '@/lib/server/coordinatorInvites'

type Payload = {
  teams: { id: string; name: string | null }[]
  teamId: string
  hasRegion: boolean
  hasArea: boolean
  counts: ScopeCounts
  cases: CoordinatorCaseItem[]
  hasMore: boolean
  nextOffset: number
  nudged: NudgedCase[]
}

function CaseRowBody({ item }: { item: CoordinatorCaseItem }) {
  const t = useTranslations('support.coordinator')
  const tCard = useTranslations('support.card')
  const locale = useLocale()
  const titleOf = useSupportCaseTitle()
  if (item.locked) {
    return (
      <>
        <span className="text-t14 font-bold text-mist">{t('list.locked')}</span>
        <span className="text-t12 text-mist">{tCard('lockedNote')}</span>
      </>
    )
  }
  const m = item.match
  return (
    <>
      <span className="text-t14_5 font-bold leading-[1.5]">{titleOf(item)}</span>
      <span className="flex flex-wrap gap-1">
        {item.areaGoals.map((g) => <GoalChip key={g} subject={item.subjectType} goal={g} />)}
        {item.urgent && <Chip color="coral">{tCard('urgent')}</Chip>}
        {item.isMinor && <Chip color="lamp">{tCard('minor')}</Chip>}
        {item.subjectType !== 'PERSON' && <Chip>{item.subjectType === 'COMPANY' ? tCard('company') : tCard('community')}</Chip>}
        {item.regionCode && <Chip>{regionText(item, locale)}</Chip>}
      </span>
      {m && (m.area || m.region) && <span className="text-t12 font-bold text-leaf-ink">{m.area && m.region ? t('list.match.both') : m.area ? t('list.match.area') : t('list.match.region')}</span>}
      <span className="flex items-center justify-between text-t12">
        <WaitingText wait={waitingLabel(item.waitingHours)} />
        {item.nudges > 0 && <span className="text-mist">{t('list.nudges', { count: item.nudges })}</span>}
      </span>
    </>
  )
}

function CaseRowCard({ item, face }: { item: CoordinatorCaseItem; face: string }) {
  if (item.locked) return <Card tone="support" className="flex flex-col gap-1 p-3.5"><CaseRowBody item={item} /></Card>
  return (
    <Link href={coordinatorHref(`/cases/${item.id}`, face)} className="no-underline">
      <Card tone="support" className="flex flex-col gap-2 p-3.5 text-ink"><CaseRowBody item={item} /></Card>
    </Link>
  )
}

// パソコンの一覧。押すと右の中身が替わる
function CaseRows({ items, selected, onPick }: { items: CoordinatorCaseItem[]; selected: string | null; onPick: (id: string) => void }) {
  return (
    <ul className="m-0 flex list-none flex-col overflow-hidden rounded-tool border border-line bg-paper p-0">
      {items.map((c) => (
        <li key={c.id} className="border-t border-line first:border-t-0">
          {c.locked ? <span className="flex flex-col gap-1 p-3.5"><CaseRowBody item={c} /></span> : (
            <button type="button" aria-current={c.id === selected ? 'true' : undefined} onClick={() => onPick(c.id)}
              className={cx('flex w-full flex-col gap-2 p-3.5 text-left text-ink', c.id === selected ? 'bg-tomoshibi-soft shadow-[inset_0_0_0_2px_var(--color-night)]' : 'hover:bg-steel-faint')}>
              <CaseRowBody item={c} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-tool border border-line bg-paper px-3.5">
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-2 text-t14 font-bold">
        {title}<span aria-hidden className="text-mist group-open:rotate-180">⌄</span>
      </summary>
      <ul className="m-0 flex list-none flex-col p-0 pb-2">{children}</ul>
    </details>
  )
}

function NudgedRow({ item, face }: { item: NudgedCase; face: string }) {
  const t = useTranslations('support.coordinator.list')
  const body = (
    <>
      <span className="text-t13_5 font-bold leading-[1.5]">{item.locked ? t('locked') : item.title ?? item.displayId}</span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip color={item.state === 'waiting' ? 'outline' : item.state === 'closed' ? 'steel' : 'leaf'}>{t(`state.${item.state}`)}</Chip>
        {item.byNudged && <span className="text-t12 text-ink-soft">{t('byNudged')}</span>}
      </span>
    </>
  )
  const className = 'flex flex-col gap-1.5 border-t border-line py-3 text-ink no-underline'
  // 受付が続いている相談だけ開ける(支援中・終わった相談の中身は、支えている団体だけが読める)
  const open = item.title !== null && (item.state === 'waiting' || item.state === 'offered')
  return <li>{open ? <Link href={coordinatorHref(`/cases/${item.id}`, face)} className={className}>{body}</Link> : <span className={className}>{body}</span>}</li>
}

function CaseList({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const tCase = useTranslations('support.case')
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
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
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
  const open = shown.filter((c) => !c.locked)
  const selected = desk ? open.find((c) => c.id === picked) ?? open[0] ?? null : null
  return (
    <>
      <div className="flex flex-col gap-3 desk:flex-row desk:items-end desk:gap-4">
        <div className={cx('grid gap-2 desk:w-[480px]', data.teams.length > 1 && 'grid-cols-2')}>
          {data.teams.length > 1 && (
            <SelectField label={t('list.team')} value={data.teamId} onChange={(e) => { setTeam(e.target.value); setScope('mine') }}>
              {data.teams.map((x) => <option key={x.id} value={x.id}>{x.name ?? t('wholeOrg')}</option>)}
            </SelectField>
          )}
          <SelectField label={t('list.scopeLabel')} value={scope} onChange={(e) => setScope(scopes.find((s) => s === e.target.value) ?? 'mine')}>
            {scopes.map((s) => <option key={s} value={s}>{t(`list.scope.${s}`, { count: data.counts[s] })}</option>)}
          </SelectField>
        </div>
        <div className="desk:pb-3.5"><SectionLabel>{t('list.lead')}</SectionLabel></div>
      </div>
      {error !== null && <ErrorNote>{t('loadFailed')}</ErrorNote>}
      {shown.length === 0 && <p className="m-0 px-1 text-t13 text-mist">{t('list.none')}</p>}
      <div className={cx('flex flex-col gap-3', shown.length > 0 && 'desk:grid desk:grid-cols-[minmax(300px,1fr)_minmax(0,2.6fr)] desk:items-start desk:gap-4')}>
        <div className="flex min-w-0 flex-col gap-3">
          {desk
            ? shown.length > 0 && <CaseRows items={shown} selected={selected?.id ?? null} onPick={setPicked} />
            : shown.map((c) => <CaseRowCard key={c.id} item={c} face={face.key} />)}
          {tail.hasMore && <Button tone="support" variant="outline" disabled={busy} onClick={() => void more()}>{t('list.more')}</Button>}
          {moreFailed && <ErrorNote>{t('loadFailed')}</ErrorNote>}
          {data.nudged.length > 0 && (
            <Fold title={t('list.nudged', { count: data.nudged.length })}>
              {data.nudged.map((n) => <NudgedRow key={n.id} item={n} face={face.key} />)}
            </Fold>
          )}
          {invited && invited.organizations.length > 0 && (
            <Fold title={t('list.invited', { count: invited.organizations.length })}>
              {invited.organizations.map((o) => (
                <li key={`${o.name}${o.at}`} className="flex items-center justify-between gap-2 border-t border-line py-3">
                  <span className="text-t13_5 font-bold">{o.name}</span>
                  {o.state && <Chip color={o.state === 'APPROVED' ? 'leaf' : 'outline'}>{o.state === 'APPROVED' ? t('list.invitedApproved') : t('list.invitedPending')}</Chip>}
                </li>
              ))}
            </Fold>
          )}
        </div>
        {/* 一覧を下まで送っても、中身が見えたままにする。下のタブに隠れない高さで中を送り、送り切ったらページが動く */}
        {desk && shown.length > 0 && (
          <div key={selected?.id ?? 'locked'} className="sticky top-3 max-h-[calc(100dvh-88px)] min-w-0 overflow-y-auto rounded-tool">
            {selected
              ? <CaseDetail id={selected.id} face={face} onAsked={reload} />
              : <Card tone="support" className="p-4"><Lead>{tCase('lockedBody')}</Lead></Card>}
          </div>
        )}
      </div>
    </>
  )
}

export default function CoordinatorCasesPage() {
  return <CoordinatorPage tab="cases">{(face) => <CaseList face={face} />}</CoordinatorPage>
}
