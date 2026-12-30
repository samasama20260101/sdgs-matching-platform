'use client'

// 規約に同意し直していない人の画面に出す。同意しなくても、載せている顔写真と、公開ページの自分の名前を外せるようにする。
// どちらも載せていない人には何も出さない
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, ErrorNote, Frame, Lead } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { useApplied } from '@/components/support/useApplied'

function Item({ kind, text, path }: { kind: 'photo' | 'name'; text: string; path: string }) {
  const t = useTranslations('support.stopShowing')
  const [busy, setBusy] = useState(false)
  const [removed, setRemoved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(path, { method: 'DELETE' })
      setRemoved(true)
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      {!removed && <span className="wrap-anywhere text-body leading-[1.7]">{text}</span>}
      <ErrorNote>{error}</ErrorNote>
      {!removed && <Button variant="outline" disabled={busy} onClick={() => void remove()}>{t(kind === 'photo' ? 'removePhoto' : 'removeName')}</Button>}
      {removed && <p role="status" className="m-0 text-body leading-[1.7]">{t(kind === 'photo' ? 'photoRemoved' : 'nameRemoved')}</p>}
    </div>
  )
}

export function StopShowing() {
  const t = useTranslations('support.stopShowing')
  const faces = useReadyMe()?.faces
  const named = faces?.organizations.filter((o) => o.publicName !== null) ?? []
  const hasPhoto = faces?.individual?.hasPhoto === true
  if (!hasPhoto && named.length === 0) return null
  return (
    <Frame title={t('title')}>
      <Lead>{t('lead')}</Lead>
      {hasPhoto && <Item kind="photo" text={t('photo')} path="/api/support/profile/photo" />}
      {named.map((o) => (
        <Item key={o.organizationId} kind="name" text={t('name', { organization: o.organizationName, name: o.publicName ?? '' })} path={`/api/support/orgs/${o.organizationId}/public-name`} />
      ))}
    </Frame>
  )
}

// 同意しなくても、自分の手伝いの応募を見て取り下げられるようにする入口(#242)。手伝いの募集を閉じている環境では、応募がある人にだけ出す
export function MyApplicationsLink() {
  const t = useTranslations('support.recruit.mine')
  const me = useReadyMe()
  const applied = useApplied(me?.recruitmentsOpen === false && me.faces.individual !== null)
  return me?.faces.individual && (me.recruitmentsOpen || applied) ? <ButtonLink href="/support/applications" variant="quiet" className="text-left">{t('withoutConsent')}</ButtonLink> : null
}
