'use client'

// はじめる(盤 11): 1 ／ 2 ログイン(LINE・Google・メールに届くコード。パスワードは作らない。メールが使えなくなった人は確認済みの電話番号の SMS、#155)
//                    LINE は日本からの接続・日本語の画面・前に LINE で入った端末だけに出す(#181、src/lib/domain/lineLogin.ts)
//                    Google は、クライアント ID があれば公式のボタンで自分のドメインの画面から入る(#183、src/lib/domain/googleLogin.ts)。なければ Supabase の画面を通る
//                    コードを送る前に、ボットよけの印(Turnstile、#225)を取って Supabase Auth に渡す。確かめるのも断るのも Supabase
//                    2 ／ 2 呼び名・年齢・国と地域・言語(名前・電話・住所・性別・生年月日は聞かない)
import { Suspense, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase/client'
import { apiFetch } from '@/lib/client/api'
import { useRouter } from '@/i18n/navigation'
import { isAppLocale, withLocalePath } from '@/i18n/routing'
import { useSession } from '@/components/app/SessionProvider'
import { AppHeader } from '@/components/app/AppShell'
import { SessionTrouble } from '@/components/app/RequireMe'
import { Button, ErrorNote, Heading, Lead, Screen, SectionLabel, Spinner, StepBar, TextField, Tip } from '@/components/app/ui'
import { ConsentFields, NO_CONSENT } from '@/components/app/ConsentPanel'
import { draftToPayload, emptyProfileDraft, profileDraftErrors, ProfileFields, type ProfileDraft } from '@/components/app/ProfileFields'

import { safeNext } from '@/lib/domain/safeNext'
import { normalizePhone } from '@/lib/domain/accountEmail'
import { isLineOnly, LINE_PROVIDER } from '@/lib/domain/lineLogin'
import { lineLoginParams, useOfferLineLogin } from '@/lib/client/lineLogin'
import { clearPendingCode, readPendingCode, savePendingCode } from '@/lib/client/pendingCode'
import { useFormErrors } from '@/lib/client/formErrors'
import { resendWait } from '@/lib/domain/pendingCode'
import { isIosHomeScreenApp } from '@/lib/client/homeScreen'
import { startOAuthLogin } from '@/lib/client/oauthLogin'
import { offersGoogle } from '@/lib/domain/googleLogin'
import { setGoogleTried, useGoogleLoginMode } from '@/lib/client/googleLogin'
import { GoogleLogin } from '@/components/app/GoogleLogin'
import { LineLoginButton } from '@/components/app/LineLoginButton'
import { isCaptchaError } from '@/lib/domain/turnstile'
import { Turnstile, TurnstileTrouble, useTurnstile } from '@/components/app/Turnstile'

const RESEND_SECONDS = 60
const LINK_LINE_PATH = '/me?line=link'



function LoginStep({ next, onLostEmail, linkLineAfter = false }: { next: string; onLostEmail?: () => void; linkLineAfter?: boolean }) {
  const t = useTranslations('app.start')
  const locale = useLocale()
  // メールで入り直してから LINE をつなぐ人には、LINE の入口を出さない(また別のアカウントができる)
  const offerLine = useOfferLineLogin() && !linkLineAfter
  const googleMode = useGoogleLoginMode()
  const offerGoogle = offersGoogle(googleMode)
  // コードを見にメールのアプリへ移っているあいだに読み直されたら、コードの入力欄から続ける(この段は、ログインしているかを端末で確かめてから描く)
  const [pending] = useState(readPendingCode)
  const [email, setEmail] = useState(pending?.email ?? '')
  const [sentTo, setSentTo] = useState<string | null>(pending?.email ?? null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(() => (pending ? resendWait(pending, Date.now(), RESEND_SECONDS) : 0))
  const [captchaFailed, setCaptchaFailed] = useState(false)
  const { turnstileRef, getToken } = useTurnstile()

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  // アプリの中のほかの画面へ移ったら、コード待ちを残さない(読み直し・LINE や Google の画面への移動では動かないので残る)。
  // 開発中の二重の実行で消えないように、読めたものは置き直す
  useEffect(() => {
    if (pending) savePendingCode(pending)
    return clearPendingCode
  }, [pending])

  // Google とメールのリンクは別のページ(/auth/callback)に戻るので、戻り先をクエリで持たせる
  // (持たせないと、会社として相談する → ログイン のあと、相談の画面でなくホームに着く)
  // via=line は、戻ったときにこの端末で LINE を使ったと覚えるため(次から海外・英語の画面でも LINE を出す)
  const callbackUrl = (via?: 'line') => `${window.location.origin}${withLocalePath(locale, '/auth/callback')}?next=${encodeURIComponent(next)}${via ? `&via=${via}` : ''}`

  const sendCode = async () => {
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError(t('emailInvalid'))
      return
    }
    setBusy(true)
    setError(null)
    setCaptchaFailed(false)
    const captchaToken = (await getToken()) ?? undefined
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: true, emailRedirectTo: callbackUrl(), captchaToken },
    })
    setBusy(false)
    if (isCaptchaError(otpError)) {
      setCaptchaFailed(true)
      return
    }
    if (otpError) {
      setError(otpError.status === 429 ? t('tooMany') : t('sendFailed'))
      return
    }
    savePendingCode({ email: address, sentAt: Date.now() })
    setSentTo(address)
    setCooldown(RESEND_SECONDS)
  }

  const verify = async () => {
    if (!sentTo) return
    const token = code.replace(/\s/g, '')
    if (!/^\d{6,8}$/.test(token)) {
      setError(t('codeInvalid'))
      return
    }
    setBusy(true)
    setError(null)
    const { error: verifyError } = await supabase.auth.verifyOtp({ email: sentTo, token, type: 'email' })
    setBusy(false)
    if (verifyError) setError(t('codeWrong'))
    // 成功するとセッションが変わり、SessionProvider が次の段に進める
  }

  const google = async () => {
    setError(null)
    // ログアウトしてもブラウザの Google のログインは残るので、毎回アカウントを選ぶ画面を出す
    // (出さないと前の Google アカウントで自動的に入り、別のアカウントに替えられない)
    const moved = await startOAuthLogin({ provider: 'google', redirectTo: callbackUrl(), queryParams: { prompt: 'select_account' } })
    if (!moved) setError(t('callbackFailed'))
  }

  // LINE から受け取るのは LINE の内部の ID だけ(scope は openid。メールアドレスは受け取らない)
  const line = async () => {
    setError(null)
    const moved = await startOAuthLogin({ provider: LINE_PROVIDER, redirectTo: callbackUrl('line'), queryParams: lineLoginParams() })
    if (!moved) setError(t('callbackFailed'))
  }

  const social = (offerGoogle || offerLine) && !sentTo

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        {/* コードを送ったあとは Google の入口を隠すので、「どちらで続けますか」でなくコードを入れる段の見出しにする */}
        <Heading className="text-balance [word-break:auto-phrase]">{t(sentTo ? 'codeTitle' : social ? 'loginTitle' : 'loginTitleEmailOnly')}</Heading>
        <Tip label={t('loginTipLabel')}>{t('loginTip')}</Tip>
      </div>
      {linkLineAfter && !sentTo && <p className="m-0 rounded-tool bg-kinari p-4 text-body leading-[1.7] text-ink">{t('linkLineAfterNote')}</p>}
      {social && (
        <>
          {offerLine && <LineLoginButton onClick={() => void line()}>{t('line')}</LineLoginButton>}
          {/* LINE のアプリに切り替えないので(lineLoginParams)、LINE のメールアドレスとパスワードを入力する。登録していない人もいる */}
          {offerLine && isIosHomeScreenApp() && <p className="m-0 text-note leading-[1.7] text-ink-soft">{t('lineInAppNote', { google: String(offerGoogle) })}</p>}
          {/* LINE をつなぐために入り直した人は、メールのコードで入ったときと同じ「マイページ」の LINE の欄に着く */}
          {googleMode === 'gis' && <GoogleLogin next={linkLineAfter ? LINK_LINE_PATH : next} onRedirect={() => void google()} />}
          {googleMode === 'oauth' && <Button variant="outline" onClick={() => void google()}>{t('google')}</Button>}
          <div className="flex items-center gap-4 text-note text-mist" aria-hidden>
            <span className="h-px flex-1 bg-line" />{t('or')}<span className="h-px flex-1 bg-line" />
          </div>
        </>
      )}
      {googleMode === 'embedded' && !sentTo && <p className="m-0 rounded-tool bg-kinari p-4 text-body leading-[1.7] text-ink">{t('googleEmbedded')}</p>}
      {!sentTo ? (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void sendCode() }}>
          <TextField label={t('email')} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="flex flex-col">
            <Turnstile ref={turnstileRef} action="login" />
            <Button type="submit" variant="night" disabled={busy}>{t('sendCode')}</Button>
          </div>
          {onLostEmail && <Button variant="quiet" className="self-start" onClick={onLostEmail}>{t('lostEmail')}</Button>}
        </form>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void verify() }}>
          <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('sentTo', { email: sentTo })}</p>
          <TextField
            label={t('code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={8}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
            className="max-w-[220px]"
          />
          <Button type="submit" variant="night" disabled={busy}>{t('verify')}</Button>
          {/* ログインのメールはコードだけでリンクを載せない(ops/supabase-auth の login-code.html)ので、リンクの案内は出さない */}
          <div className="flex flex-col">
            <Turnstile ref={turnstileRef} action="login" />
            <div className="flex flex-wrap gap-x-6">
              <Button variant="quiet" disabled={cooldown > 0 || busy} onClick={() => void sendCode()}>
                {cooldown > 0 ? t('resendIn', { seconds: cooldown }) : t('resend')}
              </Button>
              <Button variant="quiet" onClick={() => { clearPendingCode(); setSentTo(null); setCode(''); setError(null); setCaptchaFailed(false) }}>{t('changeEmail')}</Button>
            </div>
          </div>
        </form>
      )}
      <ErrorNote>{error}</ErrorNote>
      {captchaFailed && <TurnstileTrouble kind="login" google={offerGoogle && social} line={offerLine && social} busy={busy} onRetry={() => void sendCode()} />}
    </div>
  )
}

// メールアドレスが使えなくなった人の入口(#155)。電話番号を確認済みの人(個人の支え手)は、その番号に届く SMS のコードで入れる。
// 電話番号での新規登録は受け付けない(shouldCreateUser: false)。入ったあとは「マイページ」の変える欄を開いて着く(StartInner)
function PhoneLogin({ onBack, onBeforeVerify }: { onBack: () => void; onBeforeVerify: () => void }) {
  const t = useTranslations('app.start')
  const [phone, setPhone] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(0)
  const [captchaFailed, setCaptchaFailed] = useState(false)
  const { turnstileRef, getToken } = useTurnstile()

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const send = async (number: string | null) => {
    if (!number) {
      setError(t('phoneInvalid'))
      return
    }
    setBusy(true)
    setError(null)
    setCaptchaFailed(false)
    const captchaToken = (await getToken()) ?? undefined
    const { error: otpError } = await supabase.auth.signInWithOtp({ phone: number, options: { shouldCreateUser: false, captchaToken } })
    setBusy(false)
    if (isCaptchaError(otpError)) {
      setCaptchaFailed(true)
      return
    }
    if (otpError) {
      // 登録のない番号と送れなかったときを分けない(どの番号が登録済みかを外から確かめられないように)
      setError(otpError.status === 429 ? t('tooMany') : t('phoneSendFailed'))
      return
    }
    setSentTo(number)
    setCooldown(RESEND_SECONDS)
  }

  const verify = async () => {
    if (!sentTo) return
    const token = code.replace(/\s/g, '')
    if (!/^\d{6,8}$/.test(token)) {
      setError(t('codeInvalid'))
      return
    }
    setBusy(true)
    setError(null)
    onBeforeVerify()
    const { error: verifyError } = await supabase.auth.verifyOtp({ phone: sentTo, token, type: 'sms' })
    setBusy(false)
    if (verifyError) setError(t('codeWrong'))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Heading>{t('phoneTitle')}</Heading>
        <Lead>{t('phoneLead')}</Lead>
      </div>
      {!sentTo ? (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(normalizePhone(phone)) }}>
          <TextField label={t('phone')} hint={t('phoneHint')} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="flex flex-col">
            <Turnstile ref={turnstileRef} action="login" />
            <Button type="submit" variant="night" disabled={busy}>{t('sendSms')}</Button>
          </div>
        </form>
      ) : (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void verify() }}>
          <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('smsSentTo', { phone: sentTo })}</p>
          <TextField
            label={t('code')}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={8}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
            className="max-w-[220px]"
          />
          <Button type="submit" variant="night" disabled={busy}>{t('verify')}</Button>
          <div className="flex flex-col">
            <Turnstile ref={turnstileRef} action="login" />
            <Button variant="quiet" className="self-start" disabled={cooldown > 0 || busy} onClick={() => void send(sentTo)}>
              {cooldown > 0 ? t('resendIn', { seconds: cooldown }) : t('resend')}
            </Button>
          </div>
        </form>
      )}
      <ErrorNote>{error}</ErrorNote>
      {/* Google・LINE は勧めない(この入口の人が続けると、前とは別のアカウントができることがある) */}
      {captchaFailed && <TurnstileTrouble kind="login" busy={busy} onRetry={() => void send(sentTo ?? normalizePhone(phone))} />}
      <Button variant="quiet" className="self-start" onClick={onBack}>{t('backToEmail')}</Button>
    </div>
  )
}

// LINE で入ったばかりの人のうち、前にメールアドレスで使っていた人(#181)。このまま進むと別のアカウントになるので、
// いまのアカウントを消してメールアドレスで入り直し、「マイページ」で LINE をつないでもらう
function ReturningEmailUser({ onRestart }: { onRestart: () => void }) {
  const t = useTranslations('app.start')
  const { signOut } = useSession()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const restart = async () => {
    setBusy(true)
    setError(null)
    try {
      // LINE で入った直後のセッションにある LINE のアクセストークンを渡し、消すときに LINE の権限も取り消してもらう
      const { data } = await supabase.auth.getSession()
      const lineAccessToken = data.session?.provider_token ?? undefined
      await apiFetch('/api/me/discard-new', { method: 'POST', json: lineAccessToken ? { lineAccessToken } : {} })
      onRestart()
      await signOut({ keepDraft: true })
    } catch {
      setError(t('saveFailed'))
      setBusy(false)
    }
  }

  if (!open) return <Button variant="quiet" className="self-start" onClick={() => setOpen(true)}>{t('returningEmailUser')}</Button>
  return (
    <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
      <SectionLabel>{t('returningEmailUser')}</SectionLabel>
      <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('returningEmailUserBody')}</p>
      <ErrorNote>{error}</ErrorNote>
      {/* この画面の主ボタンは「はじめる」なので、ここは枠のボタンにする */}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Button variant="outline" disabled={busy} onClick={() => void restart()}>{t('returningEmailUserRestart')}</Button>
        <Button variant="quiet" onClick={() => setOpen(false)}>{t('returningEmailUserCancel')}</Button>
      </div>
    </div>
  )
}

function ProfileStep({ onDone, onRestartWithEmail }: { onDone: () => void; onRestartWithEmail: () => void }) {
  const t = useTranslations('app.start')
  const locale = useLocale()
  const { refresh, signOut, session } = useSession()
  const lineOnly = isLineOnly((session?.user.identities ?? []).map((i) => i.provider))
  const [draft, setDraft] = useState<ProfileDraft>(() => emptyProfileDraft(isAppLocale(locale) ? locale : 'ja'))
  const [consent, setConsent] = useState(NO_CONSENT)
  const { formRef, showErrors, showFirstError } = useFormErrors()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const errs = profileDraftErrors(draft)
    if (errs.displayName || errs.age || errs.country || !consent.agreed) {
      showFirstError()
      return
    }
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me', { method: 'POST', json: { ...draftToPayload(draft), acceptTerms: true, translate: consent.translate } })
      await refresh()
      onDone()
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={formRef} className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Heading size={2} className="text-balance [word-break:auto-phrase]">{t('profileTitle')}</Heading>
        <Tip label={t('profileTipLabel')}>{t('profileTip')}</Tip>
      </div>
      {lineOnly && <ReturningEmailUser onRestart={onRestartWithEmail} />}
      <ProfileFields draft={draft} onChange={setDraft} showErrors={showErrors} />
      <ConsentFields value={consent} onChange={setConsent} error={showErrors && !consent.agreed ? t('agreeRequired') : null} />
      <ErrorNote>{error}</ErrorNote>
      <Button variant="night" disabled={busy} onClick={() => void submit()}>{t('finish')}</Button>
      <Button variant="quiet" className="self-start" onClick={() => void signOut({ keepDraft: true })}>{t('useAnotherAccount')}</Button>
    </div>
  )
}

function StartInner() {
  const { state } = useSession()
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get('next'))
  const t = useTranslations('app.start')
  const [phoneMode, setPhoneMode] = useState(false)
  // 電話番号で入り直した人の着く先。メールアドレスを変えるために入ったので、「マイページ」の変える欄を開いて着く
  const [afterLogin, setAfterLogin] = useState<string | null>(null)
  // LINE で入ったが前にメールで使っていた人。メールで入り直したら、LINE をつなぐ欄を開いた「マイページ」に着く(#181)
  const [linkLineAfter, setLinkLineAfter] = useState(false)

  // どの方法でもログインできたら、メールのコード待ちは終わり
  useEffect(() => {
    if (state.status === 'ready' || state.status === 'needsOnboarding') clearPendingCode()
  }, [state.status])

  useEffect(() => {
    if (state.status !== 'ready') return
    setGoogleTried(false)
    router.replace(state.me.person.role === 'ADMIN' ? '/admin' : afterLogin ?? next)
  }, [state, router, next, afterLogin])

  return (
    <Screen>
      <AppHeader />
      <div className="flex flex-col gap-6 py-6">
        <StepBar label={state.status === 'needsOnboarding' ? t('step2') : t('step1')} step={state.status === 'needsOnboarding' ? 2 : 1} total={2} />
        {state.status === 'loading' || state.status === 'ready' ? (
          <Spinner />
        ) : state.status === 'unavailable' ? (
          <SessionTrouble />
        ) : state.status === 'needsOnboarding' ? (
          <ProfileStep onDone={() => router.replace(afterLogin ?? next)} onRestartWithEmail={() => { setLinkLineAfter(true); setAfterLogin(LINK_LINE_PATH) }} />
        ) : phoneMode ? (
          <PhoneLogin onBack={() => { setPhoneMode(false); setAfterLogin(null) }} onBeforeVerify={() => setAfterLogin('/me?email=change')} />
        ) : (
          <LoginStep next={next} onLostEmail={() => setPhoneMode(true)} linkLineAfter={linkLineAfter} />
        )}
      </div>
    </Screen>
  )
}

export default function StartPage() {
  return (
    <Suspense fallback={<Screen><Spinner /></Screen>}>
      <StartInner />
    </Suspense>
  )
}

