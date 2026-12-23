'use client'

// 団体からの招待(わたしのメールに届いたもの)。受けると団体の一員になり、支える側の画面が使える。
// 支え手向け利用規約にまだ同意していない人には、受ける前に要点を見せて同意してもらう
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useReadyMe, useSession } from '@/components/app/SessionProvider'
import { Button, Heading, Lead } from '@/components/app/ui'
import { canSupportAtAge } from '@/lib/domain/age'
import { NO_SUPPORTER_CONSENT, SUPPORTER_CONSENT_JSON, SupporterConsentFields, supporterConsentDone } from './SupporterConsent'

type Invitation = { id: string; role: string; organizationName: string; expiresAt: string }

export function Invitations() {
  const t = useTranslations('support.invitations')
  const { refresh } = useSession()
  const me = useReadyMe()
  const allowed = !me || canSupportAtAge(me.person.age)
  const needsConsent = me?.supporterConsentUpToDate === false
  const [consent, setConsent] = useState(NO_SUPPORTER_CONSENT)
  const [accepting, setAccepting] = useState<string | null>(null)
  const [items, setItems] = useState<Invitation[]>([])
  const load = () => apiFetch<{ invitations: Invitation[] }>('/api/me/invitations').then((d) => setItems(d.invitations)).catch(() => setItems([]))
  useEffect(() => { void load() }, [])
  const act = async (id: string, action: 'accept' | 'decline') => {
    await apiFetch(`/api/me/invitations/${id}`, { method: 'POST', json: { action, ...(action === 'accept' && needsConsent ? SUPPORTER_CONSENT_JSON : {}) } }).catch(() => undefined)
    await load()
    if (action === 'accept') await refresh()
  }
  if (items.length === 0) return null
  return (
    <section className="flex flex-col gap-4">
      {items.map((i) => (
        <div key={i.id} className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <div className="flex flex-col gap-1">
            <Heading level={2} size={3}>{t('title', { name: i.organizationName })}</Heading>
            <Lead>{allowed ? t('lead') : t('underAge')}</Lead>
          </div>
          {accepting === i.id && (
            <>
              <Lead>{t('consentLead')}</Lead>
              <SupporterConsentFields value={consent} onChange={setConsent} />
            </>
          )}
          <div className="flex gap-4">
            {allowed && (accepting === i.id
              ? <Button tone="support" variant="night" className="flex-1" disabled={!supporterConsentDone(consent)} onClick={() => void act(i.id, 'accept')}>{t('agreeAndAccept')}</Button>
              : <Button tone="support" variant="night" className="flex-1" onClick={() => { if (needsConsent) setAccepting(i.id); else void act(i.id, 'accept') }}>{t('accept')}</Button>)}
            <Button tone="support" variant="outline" onClick={() => void act(i.id, 'decline')}>{t('decline')}</Button>
          </div>
        </div>
      ))}
    </section>
  )
}
