'use client'

// 登録していない支援団体に送る招待リンク(#212)。送るのは本人(メールなど)で、アプリからは送らない
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { getPathname } from '@/i18n/navigation'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, ErrorNote, Lead, Spinner, TextArea } from '@/components/app/ui'
import type { FaceOption } from '@/components/support/useFace'
import { dayText, Dialog } from './parts'

export function InviteDialog({ face, onClose }: { face: FaceOption; onClose: () => void }) {
  const t = useTranslations('support.coordinator')
  const locale = useLocale()
  const name = useReadyMe()?.person.displayName ?? ''
  const [text, setText] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'copyFailed' | 'loadFailed'>('idle')
  const org = face.label
  useEffect(() => {
    let alive = true
    apiFetch<{ token: string; expiresAt: string }>('/api/support/coordinator/invites', { method: 'POST', json: { face: face.key } })
      .then((d) => {
        if (!alive) return
        const url = `${window.location.origin}${getPathname({ href: `/invite/${d.token}`, locale })}`
        setText(t('invite.text', { org, name, date: dayText(d.expiresAt, locale), url }))
      })
      .catch(() => { if (alive) setState('loadFailed') })
    return () => { alive = false }
  }, [face.key, org, name, locale, t])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? '')
      setState('copied')
    } catch {
      setState('copyFailed')
    }
  }
  return (
    <Dialog title={t('invite.title')} onClose={onClose}>
      <Lead>{t('invite.note')}</Lead>
      {text === null ? (state === 'loadFailed' ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />) : (
        // 名前は呼び名が入るので、送る前に書き直せるようにする
        <TextArea rows={9} label={t('invite.textLabel')} value={text} onChange={(e) => { setText(e.target.value); setState('idle') }} />
      )}
      {state === 'copyFailed' && <ErrorNote>{t('invite.copyFailed')}</ErrorNote>}
      <div className="grid grid-cols-2 gap-2">
        <Button tone="support" variant="outline" onClick={onClose}>{t('close')}</Button>
        <Button tone="support" variant="night" disabled={text === null} onClick={() => void copy()}>{state === 'copied' ? t('invite.copied') : t('invite.copy')}</Button>
      </div>
    </Dialog>
  )
}
