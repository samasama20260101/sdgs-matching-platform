'use client'

// 団体のページ(紹介・連絡先・活動地域・メンバー・招待)。管理の人だけが変えられる。見出しは団体名にし、団体の番号は下に小さく(画面の見直し 所見 12)
import { use, useCallback, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, Chip, DoneNote, ErrorNote, Heading, Lead, Rows, SelectField, Spinner, TextArea, TextField, Tip } from '@/components/app/ui'
import { ServiceAreaPicker, isAreaChoiceComplete, useRegions, type AreaChoice } from '@/components/support/ServiceAreaPicker'
import { OrgPhotoEditor } from '@/components/support/OrgPhotoEditor'
import { AreaPicker } from '@/components/support/AreaPicker'
import { Goal } from '@/components/support/caseText'
import { FormSection, LinkRow } from '@/components/support/formParts'
import { SOCIAL_FIELDS } from '@/lib/domain/publicSupporter'
import { areaSubjectsForFace, parseAreaKey } from '@/lib/domain/supportAreas'

type Payload = {
  organization: { id: string; display_id: string; name: string; org_type: string; vetting_status: string; bio: string | null; contact_email: string | null; population: number | null; supporter: boolean; listed: boolean; photoUrl: string | null; issue_areas: string[] | null; social_links: Record<string, unknown> | null }
  areas: Areas
  myRole: 'OWNER' | 'MEMBER'
  members: { id: string; role: string; status: string; displayName: string; isMe: boolean; publicName: string | null }[]
  invitations: { id: string; email: string; role: string }[]
}

type Areas = { country: string; registered: boolean; nationwide: boolean; regionCodes: string[] }

// 活動地域(メンバーみんなが見られ、管理の人だけが変えられる)。相談をさがすで上に並ぶ相談の地域と、公開の団体ページの地域になる
function ServiceAreas({ id, areas, canEdit, onSaved }: { id: string; areas: Areas; canEdit: boolean; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.org')
  const locale = useLocale()
  const regions = useRegions(areas.country)
  const [editing, setEditing] = useState(false)
  const [choice, setChoice] = useState<AreaChoice>({ nationwide: false, regionCodes: [] })
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nameOf = (code: string) => {
    const r = regions?.find((x) => x.code === code)
    return r ? (locale === 'ja' ? r.name_local : r.name_en) : code
  }
  const startEdit = () => {
    setChoice({ nationwide: areas.nationwide, regionCodes: areas.regionCodes })
    setError(null)
    setSaved(null)
    setEditing(true)
  }
  const complete = isAreaChoiceComplete(choice)
  const save = async () => {
    if (!complete) return
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/support/orgs/${id}/areas`, { method: 'PUT', json: { nationwide: choice.nationwide === true, regionCodes: choice.nationwide ? [] : choice.regionCodes } })
      await onSaved()
      setEditing(false)
      setSaved(t('saved'))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormSection label={t('areas')} tip={{ label: t('areasTipLabel'), text: t('areasTip') }}>
      {!editing ? (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {areas.nationwide ? <span>{t('areasNationwide')}</span>
              : areas.regionCodes.length > 0 ? areas.regionCodes.map((c) => <span key={c}>{nameOf(c)}</span>)
                : <span className="text-mist">{t('areasNone')}</span>}
          </div>
          {!areas.registered && areas.regionCodes.length > 0 && <span className="text-note text-mist">{t('areasFromApplication')}</span>}
          {canEdit && <Button tone="support" variant="outline" className="self-start" onClick={startEdit}>{t('areasEdit')}</Button>}
        </>
      ) : (
        <>
          <ServiceAreaPicker country={areas.country} value={choice} onChange={setChoice} label={t('areas')} />
          <div className="grid grid-cols-2 gap-4">
            <Button tone="support" variant="outline" disabled={busy} onClick={() => setEditing(false)}>{t('areasCancel')}</Button>
            <Button tone="support" variant="night" disabled={busy || !complete} onClick={() => void save()}>{t('save')}</Button>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </>
      )}
      <DoneNote>{saved}</DoneNote>
    </FormSection>
  )
}

// 取り組む社会課題(#211。メンバーみんなが見られ、管理の人だけが変えられる)。相談をさがすで、合う相談を上に並べるのに使う
function IssueAreas({ id, areas, canEdit, onSaved }: { id: string; areas: string[]; canEdit: boolean; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.org')
  const tJoin = useTranslations('support.join')
  const [editing, setEditing] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const startEdit = () => {
    setPicked(areas)
    setError(null)
    setSaved(null)
    setEditing(true)
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/support/orgs/${id}`, { method: 'PATCH', json: { issueAreas: picked } })
      await onSaved()
      setEditing(false)
      setSaved(t('saved'))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  const subjects = areaSubjectsForFace('ORGANIZATION')
  const groups = subjects
    .map((subject) => ({ subject, goals: areas.flatMap((k) => { const a = parseAreaKey(k); return a && a.subject === subject ? [a.goal] : [] }) }))
    .filter((g) => g.goals.length > 0)
  return (
    <FormSection label={t('issueAreas')} tip={{ label: t('issueAreasTipLabel'), text: t('issueAreasTip') }}>
      {!editing ? (
        <>
          {groups.length === 0 && <span className="text-body text-mist">{t('issueAreasNone')}</span>}
          {groups.map((g) => (
            <div key={g.subject} className="flex flex-col gap-1">
              <span className="text-note text-mist">{tJoin(`skillsFor.${g.subject}`)}</span>
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                {g.goals.map((goal) => <Goal key={goal} subject={g.subject} goal={goal} />)}
              </span>
            </div>
          ))}
          {canEdit && <Button tone="support" variant="outline" className="self-start" onClick={startEdit}>{t('issueAreasEdit')}</Button>}
        </>
      ) : (
        <>
          <span className="text-note text-mist">{tJoin('skillsNote')}</span>
          <AreaPicker subjects={subjects} value={picked} onChange={setPicked} />
          <div className="grid grid-cols-2 gap-4">
            <Button tone="support" variant="outline" disabled={busy} onClick={() => setEditing(false)}>{t('areasCancel')}</Button>
            <Button tone="support" variant="night" disabled={busy} onClick={() => void save()}>{t('save')}</Button>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </>
      )}
      <DoneNote>{saved}</DoneNote>
    </FormSection>
  )
}

type SocialKey = Exclude<(typeof SOCIAL_FIELDS)[number], 'others'>
type SocialForm = Record<SocialKey, string> & { others: string[] }

const SOCIAL_KEYS = SOCIAL_FIELDS.filter((key): key is SocialKey => key !== 'others')

function socialForm(saved: Record<string, unknown> | null): SocialForm {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const others = Array.isArray(saved?.others) ? saved.others : []
  return {
    ...(Object.fromEntries(SOCIAL_KEYS.map((key) => [key, text(saved?.[key])])) as Record<SocialKey, string>),
    others: [0, 1, 2].map((i) => text(others[i])),
  }
}

// ウェブサイトと SNS。公開ページに出るのは支援団体だけなので、相談のための団体には出さない
function SocialFields({ value, errorCode, onChange }: { value: SocialForm; errorCode: string | null; onChange: (v: SocialForm) => void }) {
  const t = useTranslations('support.org')
  const errorOf = (key: SocialKey) => {
    if (errorCode !== `SOCIAL_${key.toUpperCase()}`) return null
    if (key === 'website') return t('socialUrlError')
    return t(key === 'twitter' || key === 'instagram' ? 'socialAccountError' : 'socialServiceError', { key })
  }
  const hints: Partial<Record<SocialKey, string>> = { twitter: t('socialTwitterHint'), instagram: t('socialInstagramHint') }
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      <legend className="p-0 text-body font-bold">{t('socialTitle')}</legend>
      <p className="m-0 text-note text-mist">{t('socialPublic')}</p>
      {SOCIAL_KEYS.map((key) => (
        <TextField key={key} label={t(`socialFields.${key}`)} hint={hints[key]} value={value[key]} maxLength={2048} autoCapitalize="none" autoComplete="off" spellCheck={false} error={errorOf(key)} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
      ))}
      {value.others.map((other, i) => (
        <TextField
          key={i}
          label={`${t('socialFields.others')} ${i + 1}`}
          hint={i === 0 ? t('socialOthersHint') : undefined}
          value={other}
          maxLength={2048}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          error={errorCode === `SOCIAL_OTHERS_${i + 1}` ? t('socialUrlError') : null}
          onChange={(e) => onChange({ ...value, others: value.others.map((v, n) => (n === i ? e.target.value : v)) })}
        />
      ))}
    </fieldset>
  )
}

// 団体の紹介・連絡先・対象の人数を直す(管理の人だけ)。人数は、運営が規模を知るために審査の画面で見る
function Profile({ id, o, onSaved }: { id: string; o: Payload['organization']; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.org')
  // コーディネーターを募っていないあいだは、声かけの話を出さない
  const coordinatorOpen = useReadyMe()?.coordinatorApplicationsOpen === true
  const [social, setSocial] = useState(() => socialForm(o.social_links))
  const [socialError, setSocialError] = useState<string | null>(null)
  const { formRef, showFirstError } = useFormErrors()
  const [bio, setBio] = useState(o.bio ?? '')
  const [contactEmail, setContactEmail] = useState(o.contact_email ?? '')
  const [population, setPopulation] = useState(o.population === null ? '' : String(o.population))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    setSaved(null)
    setError(null)
    setSocialError(null)
    const pop = population.trim() === '' ? null : Number(population)
    try {
      await apiFetch(`/api/support/orgs/${id}`, {
        method: 'PATCH',
        json: { ...(o.supporter ? { socialLinks: social } : {}), bio: bio.trim() || null, contactEmail: contactEmail.trim() || null, population: pop !== null && Number.isInteger(pop) && pop > 0 ? pop : null },
      })
      await onSaved()
      setSaved(t('saved'))
    } catch (e) {
      if (e instanceof ApiError && e.code?.startsWith('SOCIAL_')) {
        setSocialError(e.code)
        showFirstError()
      } else setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormSection label={t('profile')} className="gap-6">
      <TextArea label={t('bio')} value={bio} maxLength={1000} rows={3} onChange={(e) => setBio(e.target.value)} />
      <TextField label={o.supporter ? <span className="inline-flex items-center gap-2">{t('contactEmail')} <Tip label={t('contactEmailTipLabel')}>{t('contactEmailTip', { coordinator: coordinatorOpen ? 'yes' : 'no' })}</Tip></span> : t('contactEmail')} hint={o.supporter ? t('contactEmailHint') : t('contactEmailHintConsult')} type="email" value={contactEmail} maxLength={254} onChange={(e) => setContactEmail(e.target.value)} />
      <TextField label={t('population')} hint={t('populationHint')} inputMode="numeric" value={population} onChange={(e) => setPopulation(e.target.value.replace(/[^0-9]/g, ''))} />
      {o.supporter && <div ref={formRef}><SocialFields value={social} errorCode={socialError} onChange={setSocial} /></div>}
      <Button tone="support" variant="night" disabled={busy} onClick={() => void save()}>{t('save')}</Button>
      <ErrorNote>{error}</ErrorNote>
      <DoneNote>{saved}</DoneNote>
    </FormSection>
  )
}

function Org({ id }: { id: string }) {
  const t = useTranslations('support.org')
  const tStatus = useTranslations('support.vetting')
  const tRecruit = useTranslations('support.recruit')
  const recruitmentsOpen = useReadyMe()?.recruitmentsOpen === true
  const fetchOrg = useCallback(() => apiFetch<Payload>(`/api/support/orgs/${id}`), [id])
  const { data, error: loadError, reload } = useLoad(fetchOrg)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'MEMBER' | 'OWNER'>('MEMBER')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const loadMessage = loadError ? t('notFound') : null

  const invite = async () => {
    setError(null)
    setNotice(null)
    try {
      await apiFetch(`/api/support/orgs/${id}/invitations`, { method: 'POST', json: { email, role } })
      setEmail('')
      setNotice(t('invited'))
      await reload()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'ALREADY' ? t('alreadyInvited') : t('inviteFailed'))
    }
  }
  const cancelInvite = async (invitationId: string, email: string) => {
    setError(null)
    setNotice(null)
    try {
      await apiFetch(`/api/support/orgs/${id}/invitations/${invitationId}`, { method: 'DELETE' })
      setNotice(t('inviteCancelled', { email }))
    } catch (e) {
      setError(t(e instanceof ApiError && e.status === 404 ? 'inviteNotPending' : 'inviteCancelFailed', { email }))
    }
    // 取り消せなかったときも読み直す(もう受けられていた・期限が切れていたことがある)
    await reload()
  }
  const change = async (membershipId: string, body: { role: string } | { remove: true } | { removePublicName: true }) => {
    setError(null)
    try {
      await apiFetch(`/api/support/orgs/${id}/members/${membershipId}`, { method: 'PATCH', json: body })
      await reload()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'LAST_OWNER' ? t('lastOwner') : t('changeFailed'))
    }
  }

  if (!data && loadMessage) return <Lead>{loadMessage}</Lead>
  if (!data) return <Spinner />
  const o = data.organization
  const canManage = data.myRole === 'OWNER'
  // コーディネーターの契約だけの団体(#212)には、支援団体の審査の状態を出さない
  const contractOnly = o.supporter && o.vetting_status === 'NOT_APPLIED'
  return (
    <>
      <div className="flex flex-col gap-1">
        <Heading>{o.name}</Heading>
        {!contractOnly && <Chip color={o.vetting_status === 'APPROVED' ? 'leaf' : 'outline'}>{tStatus(o.vetting_status)}</Chip>}
      </div>
      {recruitmentsOpen && o.listed && <Rows className="border-b-0"><LinkRow href={`/support/org/${id}/recruitments`}>{tRecruit('title')}</LinkRow></Rows>}
      {canManage && o.supporter && <OrgPhotoEditor id={id} name={o.name} photoUrl={o.photoUrl} onSaved={reload} />}
      {canManage && <Profile id={id} o={o} onSaved={reload} />}
      <ServiceAreas id={id} areas={data.areas} canEdit={canManage} onSaved={reload} />
      {o.supporter && <IssueAreas id={id} areas={o.issue_areas ?? []} canEdit={canManage} onSaved={reload} />}
      <FormSection label={t('members')} tip={{ label: t('membersTipLabel'), text: t('membersTip') }}>
        <Rows>
          {data.members.map((m) => (
            <li key={m.id} className="flex min-h-[56px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
              <span className="min-w-0 flex-1 basis-[120px] text-body">{m.displayName}{m.isMe ? ` ${t('me')}` : ''}</span>
              {canManage && !m.isMe ? (
                <span className="flex items-center gap-4">
                  <SelectField hideLabel label={`${m.displayName}: ${t('inviteRole')}`} value={m.role} onChange={(e) => void change(m.id, { role: e.target.value })}>
                    {(['OWNER', 'MEMBER'] as const).map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
                  </SelectField>
                  <Button tone="support" variant="quiet" className="min-w-[44px]" onClick={() => void change(m.id, { remove: true })}>{t('remove')}</Button>
                </span>
              ) : <span className="text-body text-mist">{t(`role.${m.role}`)}</span>}
              {/* 公開ページに出ている名前。管理の人は、不適切なものを削除できる(載せる・変えるのは本人だけ) */}
              {m.publicName && !m.isMe && (
                <span className="flex w-full flex-wrap items-center justify-between gap-x-4">
                  <span className="min-w-0 wrap-anywhere text-note text-mist">{t('publicNameOf', { name: m.publicName })}</span>
                  <Button variant="quiet" className="text-left" onClick={() => void change(m.id, { removePublicName: true })}>{t('publicNameRemove')}</Button>
                </span>
              )}
            </li>
          ))}
          {o.listed && <LinkRow href={`/support/org/${id}/public-name`} note={data.members.find((m) => m.isMe)?.publicName ?? t('publicNameNone')}>{t('publicNameMine')}</LinkRow>}
        </Rows>
      </FormSection>
      {canManage && (
        <FormSection line={false} label={t('invite')} tip={{ label: t('inviteTipLabel'), text: t('inviteTip') }} className="gap-6 pt-2">
          <TextField label={t('email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {/* 管理者と一般メンバーの違いは、選ぶところの i で出す(11/11 代表の Staging メモ 4) */}
          <div className="flex flex-col gap-2">
            <span className="flex items-center gap-2">
              <span aria-hidden className="text-body font-bold">{t('inviteRole')}</span>
              <Tip label={t('rolesTipLabel')}>{t('rolesTip')}</Tip>
            </span>
            <SelectField hideLabel label={t('inviteRole')} value={role} onChange={(e) => setRole(e.target.value === 'OWNER' ? 'OWNER' : 'MEMBER')}>
              <option value="MEMBER">{t('role.MEMBER')}</option>
              <option value="OWNER">{t('role.OWNER')}</option>
            </SelectField>
          </div>
          <Button tone="support" variant="night" disabled={!email.trim()} onClick={() => void invite()}>{t('sendInvite')}</Button>
          {data.invitations.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-note text-mist">{t('pendingInvites', { count: data.invitations.length })}</span>
              <Rows>
                {data.invitations.map((i) => (
                  <li key={i.id} className="flex min-h-[56px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                    <span className="min-w-0 flex-1 basis-[160px] break-all text-body">{i.email}</span>
                    <span className="flex items-center gap-4">
                      <span className="text-body text-mist">{t(`role.${i.role}`)}</span>
                      <Button tone="support" variant="quiet" className="min-w-[44px]" aria-label={`${i.email}: ${t('cancelInvite')}`} onClick={() => void cancelInvite(i.id, i.email)}>{t('cancelInvite')}</Button>
                    </span>
                  </li>
                ))}
              </Rows>
            </div>
          )}
        </FormSection>
      )}
      {notice && <span className="text-body text-leaf-ink">{notice}</span>}
      <ErrorNote>{error ?? loadMessage}</ErrorNote>
      <span className="border-t border-line pt-6 text-note text-mist">{t('displayId', { id: o.display_id })}</span>
    </>
  )
}

export default function OrgPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <RequireMe>{() => <AppFrame tone="support"><Org id={id} /></AppFrame>}</RequireMe>
}
