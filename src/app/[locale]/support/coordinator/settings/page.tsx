'use client'

// コーディネーターの画面「設定」(#212): チームと担当・メンバー・朝のメール・契約と支払い・使い方。
// 変えられるのは管理の役割の人だけ(朝のメールは本人の分)。市区町村は担当が自分の市区町村で決まるので、チームを出さない
import { useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { Link } from '@/i18n/navigation'
import { Button, Card, Chip, ErrorNote, SectionLabel, Spinner, TextField, Tip, Toggle } from '@/components/app/ui'
import { coordinatorHref, CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { dayText, IssueAreaChips } from '@/components/coordinator/parts'
import { AreaPicker } from '@/components/support/AreaPicker'
import { isAreaChoiceComplete, ServiceAreaPicker, useRegions, type AreaChoice, type Region } from '@/components/support/ServiceAreaPicker'
import type { FaceOption } from '@/components/support/useFace'
import { AREA_SUBJECTS } from '@/lib/domain/supportAreas'
import type { CoordinatorSettings } from '@/lib/server/coordinatorSettings'

type Team = CoordinatorSettings['teams'][number]

function TeamEditor({ face, team, members, onClose, onSaved }: { face: string; team: Team | null; members: CoordinatorSettings['members']; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.coordinator')
  // 団体全体の行は、名前とメンバーを持たない
  const whole = team !== null && team.name === null
  const [name, setName] = useState(team?.name ?? '')
  const [areas, setAreas] = useState<AreaChoice>(team
    // 地域を選んでいない担当(社会課題だけ)は、全国と同じ意味なので全国として開く
    ? { nationwide: team.nationwide || team.regionCodes.length === 0, regionCodes: [...team.regionCodes] }
    : { nationwide: null, regionCodes: [] })
  const [issueAreas, setIssueAreas] = useState<string[]>([...(team?.issueAreas ?? [])])
  const [picked, setPicked] = useState<string[]>([...(team?.membershipIds ?? [])])
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (request: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await request()
      await onSaved()
      onClose()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'NAME_TAKEN' ? t('settings.nameTaken') : t('saveFailed'))
      setBusy(false)
    }
  }
  const save = () => {
    if (!whole && !name.trim()) return setError(t('settings.nameRequired'))
    if (!isAreaChoiceComplete(areas)) return setError(t('settings.assignmentRequired'))
    const assignment = { nationwide: areas.nationwide, regionCodes: areas.nationwide ? [] : areas.regionCodes, municipalityCode: null, issueAreas }
    void run(() => apiFetch(team ? `/api/support/coordinator/teams/${team.id}` : '/api/support/coordinator/teams', {
      method: team ? 'PATCH' : 'POST',
      json: { face, name: whole ? null : name, assignment, membershipIds: whole ? [] : picked },
    }))
  }
  return (
    <Card tone="support" className="flex flex-col gap-4 border-2 border-night p-4">
      {whole ? <span className="text-t15 font-bold">{t('wholeOrg')}</span> : <TextField label={t('settings.teamName')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />}
      <div className="flex flex-col gap-2">
        <span className="text-t13 font-bold">{t('settings.region')}</span>
        <ServiceAreaPicker country="JP" value={areas} onChange={setAreas} label={t('settings.region')} />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-t13 font-bold">{t('settings.issues')}</span>
        <AreaPicker subjects={AREA_SUBJECTS} value={issueAreas} onChange={setIssueAreas} />
      </div>
      {!whole && (
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="p-0 pb-1 text-t13 font-bold">{t('settings.members')}</legend>
          {members.map((m) => (
            <label key={m.id} className="flex min-h-[44px] items-center gap-3 text-t14">
              <input type="checkbox" className="h-5 w-5 accent-night" checked={picked.includes(m.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} />
              {m.displayName}{m.isMe && ` ${t('settings.me')}`}
            </label>
          ))}
        </fieldset>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="grid grid-cols-2 gap-2">
        <Button tone="support" variant="outline" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
        <Button tone="support" variant="night" disabled={busy} onClick={save}>{t('save')}</Button>
      </div>
      {team && !whole && (removing ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <span className="text-t13_5 font-bold">{t('settings.removeTeamConfirm')}</span>
          <div className="grid grid-cols-2 gap-2">
            <Button tone="support" variant="outline" disabled={busy} onClick={() => setRemoving(false)}>{t('cancel')}</Button>
            <Button tone="support" variant="danger" disabled={busy} onClick={() => void run(() => apiFetch(`/api/support/coordinator/teams/${team.id}?face=${encodeURIComponent(face)}`, { method: 'DELETE' }))}>{t('settings.removeTeam')}</Button>
          </div>
        </div>
      ) : <Button tone="support" variant="quiet" className="self-start text-t13" onClick={() => setRemoving(true)}>{t('settings.removeTeam')}</Button>)}
    </Card>
  )
}

function TeamRow({ team, regions, canEdit, onEdit }: { team: Team; regions: Region[] | null; canEdit: boolean; onEdit: () => void }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const names = team.regionCodes.map((code) => { const r = regions?.find((x) => x.code === code); return r ? (locale === 'ja' ? r.name_local : r.name_en) : '' }).filter(Boolean)
  return (
    <Card tone="support" className="flex flex-col gap-2 p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="text-t14_5 font-bold">{team.name ?? t('wholeOrg')}</span>
        {canEdit && <Button tone="support" variant="quiet" className="-my-2 min-h-[44px] text-t13_5" aria-label={`${team.name ?? t('wholeOrg')}: ${t('edit')}`} onClick={onEdit}>{t('edit')}</Button>}
      </span>
      <span className="text-t13_5">{names.length > 0 ? names.join(locale === 'ja' ? '・' : ', ') : t('nationwide')}</span>
      <IssueAreaChips keys={team.issueAreas} />
      <span className="text-t12_5 text-mist">{team.name === null ? t('settings.wholeNote') : t('settings.memberCount', { count: team.membershipIds.length })}</span>
    </Card>
  )
}

function rowLink(title: string, sub: string | null, href: string) {
  return (
    <Link href={href} className="no-underline">
      <Card tone="support" className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3 text-ink">
        <span className="flex flex-col gap-0.5">
          <span className="text-t14_5 font-bold">{title}</span>
          {sub && <span className="text-t12_5 text-ink-soft">{sub}</span>}
        </span>
        <span aria-hidden>›</span>
      </Card>
    </Link>
  )
}

function Settings({ face }: { face: FaceOption }) {
  const t = useTranslations('support.coordinator')
  const tRole = useTranslations('support.org.role')
  const locale = useLocale()
  const regions = useRegions('JP')
  const { data, error, reload } = useLoad(useCallback(() => apiFetch<CoordinatorSettings>(`/api/support/coordinator/settings?face=${encodeURIComponent(face.key)}`), [face.key]))
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [mailBusy, setMailBusy] = useState(false)
  const [mailError, setMailError] = useState(false)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  const owner = data.role === 'OWNER'
  const municipality = data.orgType === 'MUNICIPALITY'
  // 団体全体を先頭に、チームは作った順
  const teams = [...data.teams].sort((a, b) => Number(a.name !== null) - Number(b.name !== null))
  const setMail = async (mailEnabled: boolean) => {
    setMailBusy(true)
    setMailError(false)
    try {
      await apiFetch('/api/support/coordinator/settings', { method: 'PATCH', json: { face: face.key, mailEnabled } })
      await reload()
    } catch {
      setMailError(true)
    } finally {
      setMailBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-3 desk:grid desk:grid-cols-2 desk:items-start desk:gap-4">
      <section className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between pr-1">
          <SectionLabel>{municipality ? t('settings.assignment') : t('settings.teams')}</SectionLabel>
          {!municipality && <Tip label={t('settings.teamsTipLabel')}>{t('settings.teamsTip')}</Tip>}
        </div>
        {municipality ? (
          <Card tone="support" className="flex flex-col gap-1.5 p-4">
            <span className="text-t14_5 font-bold">{data.municipalityName}</span>
            <span className="text-t12_5 text-mist">{t('settings.municipalityNote')}</span>
          </Card>
        ) : (
          <>
            {teams.map((x) => editing === x.id
              ? <TeamEditor key={x.id} face={face.key} team={x} members={data.members} onClose={() => setEditing(null)} onSaved={reload} />
              : <TeamRow key={x.id} team={x} regions={regions} canEdit={owner && editing === null} onEdit={() => setEditing(x.id)} />)}
            {editing === 'new' && <TeamEditor face={face.key} team={null} members={data.members} onClose={() => setEditing(null)} onSaved={reload} />}
            {owner && editing === null && <Button tone="support" variant="outline" onClick={() => setEditing('new')}>{t('settings.addTeam')}</Button>}
          </>
        )}
      </section>
      <div className="flex min-w-0 flex-col gap-3">
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('settings.memberCount', { count: data.members.length })}</SectionLabel>
          <Card tone="support" className="flex flex-col px-4 py-1">
            {data.members.map((m) => {
              const names = teams.filter((x) => x.name !== null && x.membershipIds.includes(m.id)).map((x) => x.name)
              return (
                <span key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3 first:border-t-0">
                  <span className="text-t14 font-bold">{m.displayName}{m.isMe && ` ${t('settings.me')}`}</span>
                  <span className="flex flex-wrap items-center gap-1.5"><Chip>{tRole(m.role)}</Chip>{names.length > 0 && <span className="text-t12_5 text-ink-soft">{names.join(locale === 'ja' ? '・' : ', ')}</span>}</span>
                </span>
              )
            })}
          </Card>
          {owner && rowLink(t('settings.manageMembers'), t('settings.manageNote'), `/support/org/${data.organizationId}`)}
        </section>
        <Card tone="support" className="flex flex-col gap-2 px-4 py-2">
          <Toggle checked={data.mailEnabled} disabled={mailBusy} onChange={(v) => void setMail(v)} label={t('settings.mail')} description={t('settings.mailNote')} />
          {mailError && <ErrorNote>{t('saveFailed')}</ErrorNote>}
        </Card>
        {rowLink(t('settings.contract'), data.contract?.endsOn ? t('settings.until', { plan: t(`plan.${data.contract.plan}`), date: dayText(data.contract.endsOn, locale) }) : null, coordinatorHref('/contract', face.key))}
        {rowLink(t('settings.guide'), null, coordinatorHref('/guide', face.key))}
      </div>
    </div>
  )
}

export default function CoordinatorSettingsPage() {
  return <CoordinatorPage tab="settings">{(face) => <Settings face={face} />}</CoordinatorPage>
}
