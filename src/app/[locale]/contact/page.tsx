'use client'

// お問い合わせ(最後のセーフティネット: 何度マッチングがうまくいかなくても運営につながれる)。
// 内容の種類は src/lib/domain/contactCategories.ts(値は日本語が正本で、表示だけ訳す)
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { useSession } from '@/components/app/SessionProvider'
import { Button, Card, ErrorNote, Heading, Lead, SelectField, TextArea, TextField } from '@/components/app/ui'
import { CONTACT_CATEGORIES } from '@/lib/domain/contactCategories'
import { ButtonLink } from '@/components/app/ButtonLink'

const MESSAGE_MAX = 1000

export default function ContactPage() {
  const t = useTranslations('app.contact')
  const { state } = useSession()
  const loggedIn = state.status === 'ready'
  // LINE だけで入っている人はアカウントにメールアドレスがないので、返事の宛先を書いてもらう(#181)
  const needsReplyEmail = !loggedIn || !state.me.email
  const categories = loggedIn ? CONTACT_CATEGORIES.person : CONTACT_CATEGORIES.guest
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [organization, setOrganization] = useState('')
  const [category, setCategory] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [doneId, setDoneId] = useState<string | null>(null)

  const submit = async () => {
    if (!category || !message.trim() || (!loggedIn && !name.trim()) || (needsReplyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) {
      setError(t('required'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await apiFetch<{ display_id: string }>('/api/contact', {
        method: 'POST',
        json: loggedIn ? (needsReplyEmail ? { category, message, email } : { category, message }) : { name, email, organization, category, message },
      })
      setDoneId(res.display_id)
    } catch {
      setError(t('failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppFrame tabs={loggedIn}>
      <div className="flex flex-col gap-2">
        <Heading>{t('title')}</Heading>
        <Lead>{t('lead')}</Lead>
      </div>
      {doneId ? (
        <Card className="flex flex-col gap-4 p-6">
          <Heading level={2}>{t('doneTitle')}</Heading>
          <Lead>{t('doneBody')}</Lead>
          <span className="text-body">{t('receipt')} <span className="font-mono">{doneId}</span></span>
          <ButtonLink href={loggedIn ? '/home' : '/'} variant="outline">{t('back')}</ButtonLink>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {loggedIn && needsReplyEmail && (
            <TextField label={t('replyEmail')} hint={t('replyEmailHint')} type="email" autoComplete="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
          )}
          {!loggedIn && (
            <>
              <TextField label={t('name')} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
              <TextField label={t('email')} type="email" autoComplete="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
              <TextField label={t('organization')} hint={t('optional')} value={organization} maxLength={64} onChange={(e) => setOrganization(e.target.value)} />
            </>
          )}
          <SelectField label={t('category')} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t('choose')}</option>
            {categories.map((c) => <option key={c.id} value={c.ja}>{t(`categories.${c.id}`)}</option>)}
          </SelectField>
          <div className="flex flex-col gap-2">
            <TextArea label={t('message')} value={message} maxLength={MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
            <span className="self-end text-note text-mist">{message.length} / {MESSAGE_MAX}</span>
          </div>
          {loggedIn && !needsReplyEmail && <p className="m-0 text-note text-mist">{t('loggedInNote')}</p>}
          <ErrorNote>{error}</ErrorNote>
          <Button variant="night" disabled={busy} onClick={() => void submit()}>{t('submit')}</Button>
        </div>
      )}
    </AppFrame>
  )
}
