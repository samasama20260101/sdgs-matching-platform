'use client'

// 支援団体の公開ページに載せる、自分の名前(2026-12-29 代表了承)。載せるかどうかも名前も、本人だけが決める。
// 呼び名・本名は欄に入れておかない(公開用の名前は、本人が打つ)。決まりは src/lib/domain/publicMemberName.ts
import { use, useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { LineIcon } from '@/components/app/LineIcon'
import { RequireMe } from '@/components/app/RequireMe'
import { Button, ErrorNote, Frame, Heading, Lead, Spinner, TextField, Tip } from '@/components/app/ui'
import { BackLink } from '@/components/support/formParts'
import { SupporterAvatar } from '@/components/supporters/SupporterAvatar'
import { parsePublicMemberName, PUBLIC_MEMBER_NAME_MAX, sameAsNickname } from '@/lib/domain/publicMemberName'

type Org = { organization: { name: string; photoUrl: string | null; listed: boolean }; members: { isMe: boolean; publicName: string | null }[] }

function NameForm({ id, org, saved, nickname, onSaved }: { id: string; org: Org['organization']; saved: string | null; nickname: string; onSaved: () => Promise<void> }) {
  const t = useTranslations('support.publicName')
  const [value, setValue] = useState(saved ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const parsed = parsePublicMemberName(value)

  // name があれば公開する。なければ、公開をやめる
  const save = async (name: string | null) => {
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      await apiFetch(`/api/support/orgs/${id}/public-name`, name === null ? { method: 'DELETE' } : { method: 'PUT', json: { name } })
      if (name === null) setValue('')
      await onSaved()
      setNotice(t(name === null ? 'removed' : 'published'))
    } catch (e) {
      setError(t(e instanceof ApiError && e.code === 'NOT_LISTED' ? 'notListed' : name === null ? 'removeFailed' : 'failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <TextField label={t('field')} hint={t('fieldHint')} value={value} maxLength={PUBLIC_MEMBER_NAME_MAX} autoComplete="off" onChange={(e) => { setValue(e.target.value); setNotice(null) }} />
        <ErrorNote>{!parsed.ok && parsed.reason !== 'EMPTY' && t(`errors.${parsed.reason}`)}</ErrorNote>
        {sameAsNickname(value, nickname) && (
          <p role="status" className="m-0 flex items-start gap-2 text-body leading-[1.7]"><LineIcon name="warn" size={20} className="mt-0.5 shrink-0 text-coral" />{t('sameAsNickname')}</p>
        )}
      </div>
      <Frame title={t('preview')}>
        <div className="flex items-center gap-4">
          <SupporterAvatar name={org.name} photoUrl={org.photoUrl} size="lg" />
          <span className="min-w-0 wrap-anywhere text-lead font-bold">{org.name}</span>
        </div>
        <div className="flex flex-col gap-1 border-t border-line pt-4">
          <span className="text-note text-mist">{t('members')}</span>
          <span className="wrap-anywhere text-head leading-[1.5]">{parsed.ok ? parsed.name : t('placeholder')}</span>
        </div>
      </Frame>
      <Lead>{t('searchNote')}</Lead>
      <div className="flex flex-col gap-2">
        {notice && <span role="status" className="text-body text-leaf-ink">{notice}</span>}
        <ErrorNote>{error}</ErrorNote>
        <Button disabled={busy || !parsed.ok || parsed.name === saved} onClick={() => void save(value)}>{saved ? t('change') : t('publish')}</Button>
        {saved && <Button variant="quiet" disabled={busy} className="self-center" onClick={() => void save(null)}>{t('remove')}</Button>}
      </div>
    </>
  )
}

function PublicName({ id, nickname }: { id: string; nickname: string }) {
  const t = useTranslations('support.publicName')
  const tOrg = useTranslations('support.org')
  const fetchOrg = useCallback(() => apiFetch<Org>(`/api/support/orgs/${id}`), [id])
  const { data, error, reload } = useLoad(fetchOrg)
  if (!data) return error ? <Lead>{tOrg('notFound')}</Lead> : <Spinner />
  return (
    <>
      <div className="flex flex-col gap-2">
        <BackLink href={`/support/org/${id}`}>{data.organization.name}</BackLink>
        <div className="flex items-center gap-2">
          <Heading>{t('title')}</Heading>
          <Tip label={t('tipLabel')}>{t('tip')}</Tip>
        </div>
      </div>
      {data.organization.listed
        ? <NameForm id={id} org={data.organization} saved={data.members.find((m) => m.isMe)?.publicName ?? null} nickname={nickname} onSaved={reload} />
        : <ErrorNote>{t('notListed')}</ErrorNote>}
    </>
  )
}

export default function PublicNamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  return <RequireMe>{(me) => <AppFrame tone="support"><PublicName id={id} nickname={me.person.displayName} /></AppFrame>}</RequireMe>
}
