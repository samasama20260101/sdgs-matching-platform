'use client'

// お問い合わせ(最後のセーフティネット: 何度マッチングがうまくいかなくても運営につながれる)。
// ログインしていない人だけ、送る前にボットよけの印(Turnstile、#225)を取る。印が取れなくても送り、断るかはサーバーが決める
// 内容の種類は src/lib/domain/contactCategories.ts(値は日本語が正本で、表示だけ訳す)
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ApiError, apiFetch } from '@/lib/client/api'
import { useFormErrors } from '@/lib/client/formErrors'
import { useSubmission } from '@/lib/client/submission'
import { useGoogleLoginMode } from '@/lib/client/googleLogin'
import { useOfferLineLogin } from '@/lib/client/lineLogin'
import { AppFrame } from '@/components/app/AppShell'
import { useSession } from '@/components/app/SessionProvider'
import { Button, Card, ErrorNote, Heading, Lead, SelectField, TextArea, TextField } from '@/components/app/ui'
import { offersGoogle } from '@/lib/domain/googleLogin'
import { CONTACT_CATEGORIES } from '@/lib/domain/contactCategories'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Turnstile, TurnstileTrouble, useTurnstile } from '@/components/app/Turnstile'

const MESSAGE_MAX = 1000

// LINE を出すかは接続元の国を聞くことがあるので、確認ができなかったときだけ調べる
function ContactTrouble({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  return <TurnstileTrouble kind="contact" google={offersGoogle(useGoogleLoginMode())} line={useOfferLineLogin()} busy={busy} onRetry={onRetry} />
}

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
  const [captchaFailed, setCaptchaFailed] = useState(false)
  const { turnstileRef, getToken } = useTurnstile()
  const submitOnce = useSubmission()

  const wrong = {
    name: !loggedIn && !name.trim(),
    email: needsReplyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()),
    category: !category,
    message: !message.trim(),
  }
  const { formRef, showErrors, showFirstError } = useFormErrors()
  const submit = async () => {
    if (Object.values(wrong).some(Boolean)) {
      setError(null)
      showFirstError()
      return
    }
    setBusy(true)
    setError(null)
    setCaptchaFailed(false)
    try {
      const turnstileToken = loggedIn ? null : await getToken()
      const res = await submitOnce((submissionId) => apiFetch<{ display_id: string }>('/api/contact', {
        method: 'POST',
        submissionId,
        json: loggedIn ? (needsReplyEmail ? { category, message, email } : { category, message }) : { name, email, organization, category, message, turnstileToken },
      }))
      setDoneId(res.display_id)
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      if (code === 'CAPTCHA_FAILED') setCaptchaFailed(true)
      else setError(t(code === 'RATE_LIMIT' ? 'tooMany' : 'failed'))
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
        <div ref={formRef} className="flex flex-col gap-6">
          {loggedIn && needsReplyEmail && (
            <TextField label={t('replyEmail')} hint={t('replyEmailHint')} error={showErrors && wrong.email ? t('errors.email') : null} type="email" autoComplete="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
          )}
          {!loggedIn && (
            <>
              <TextField label={t('name')} error={showErrors && wrong.name ? t('errors.name') : null} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
              <TextField label={t('email')} error={showErrors && wrong.email ? t('errors.email') : null} type="email" autoComplete="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
            </>
          )}
          <SelectField label={t('category')} error={showErrors && wrong.category ? t('errors.category') : null} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t('choose')}</option>
            {categories.map((c) => <option key={c.id} value={c.ja}>{t(`categories.${c.id}`)}</option>)}
          </SelectField>
          <div className="flex flex-col gap-2">
            <TextArea label={t('message')} error={showErrors && wrong.message ? t('errors.message') : null} value={message} maxLength={MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
            <span className="self-end text-note text-mist">{message.length} / {MESSAGE_MAX}</span>
          </div>
          {!loggedIn && <TextField label={t('organization')} hint={t('optional')} value={organization} maxLength={64} onChange={(e) => setOrganization(e.target.value)} />}
          {loggedIn && !needsReplyEmail && <p className="m-0 text-note text-mist">{t('loggedInNote')}</p>}
          <ErrorNote>{error}</ErrorNote>
          {captchaFailed && <ContactTrouble busy={busy} onRetry={() => void submit()} />}
          <div className="flex flex-col">
            {state.status !== 'loading' && !loggedIn && <Turnstile ref={turnstileRef} action="contact" />}
            <Button variant="night" disabled={busy} onClick={() => void submit()}>{t('submit')}</Button>
          </div>
        </div>
      )}
    </AppFrame>
  )
}
