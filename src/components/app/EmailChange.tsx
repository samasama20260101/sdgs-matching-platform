'use client'

// ログインに使うメールアドレスを本人が変える(#155・#241)。「マイページ」のログインの方法の欄に置く。
// 今のアドレスに届いた 6 けたのコード → 新しいアドレスに届いたコード、の順に聞く。両方を確かめるのは Auth(double_confirm_changes = true)で、
// Auth は 2 通を同時に送るため、新しいアドレスは初めに書いてもらう。順番と、人ごとの決まりは src/lib/domain/accountEmail.ts。
// LINE だけで入っている人(#181)はアドレスがないので、新しいアドレスのコードだけで「登録する」になる。
// 今のアドレスのメールを見られない人は、ほかのログインの方法(Google・LINE・SMS)でログインし直すと、/api/me/email から新しいアドレスのコードだけで変えられる。
// 押した人に見せる案内は、その人に当てはまる 1 つだけ(lostEmailGuide)
// 変わったことは、今までのアドレスに知らせる(Auth の email-changed-notification.html か /api/me/email)。
// 知らせのメールは送るたびに Auth からアドレスを読むので、ここで変えれば知らせの宛先も変わる(users にメールは持たない)
import { useCallback, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { supabase } from '@/lib/supabase/client'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { useStoredValue } from '@/lib/client/storedValue'
import { LAST_LOGIN_KEY } from '@/lib/domain/lineLogin'
import { advanceEmailChange, codeToRecheck, emailChangeError, lostEmailGuide, METHOD_SETTLED_DAYS, normalizeEmail, RELOGIN_FRESH_MINUTES, startEmailChange, type EmailChangeError, type EmailChangeProgress, type ReloginMethod, type ReloginMethods } from '@/lib/domain/accountEmail'
import { Button, ErrorNote, Lead, SectionLabel, Spinner, StepBar, TextField } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { useSession } from '@/components/app/SessionProvider'

const RESEND_SECONDS = 60

type ChangeState = ReloginMethods & { confirmedBy: ReloginMethod | null; currentCodeSent: boolean }
const NOTHING: ChangeState = { confirmedBy: null, ready: [], waiting: [], currentCodeSent: false }

// 「マイページ」の LINE の行。追加の案内から、ここへ移る
export const LINE_ROW_ID = 'login-line'
// ログインし直した人が戻ってくるときの目印。このときは初めから、新しいアドレスのコードだけで変える画面にする
const RELOGIN_QUERY = '?email=change'

type Props = {
  current: string | null
  // 支援団体のメンバーか・この人の「マイページ」に LINE を追加する入口が出ているか
  supporterMember: boolean
  canAddLine: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onChanged: () => Promise<void>
}

export function EmailChange({ current, supporterMember, canAddLine, open, onOpenChange, onChanged }: Props) {
  const t = useTranslations('app.me')
  const [done, setDone] = useState(false)
  if (!open) {
    return (
      <>
        {done && <p className="m-0 text-note text-leaf-ink" role="status">{t('emailChanged')}</p>}
        <Button variant="quiet" onClick={() => { setDone(false); onOpenChange(true) }} className="self-start">{current ? t('changeEmail') : t('addEmail')}</Button>
      </>
    )
  }
  return <EmailChangeForm current={current} supporterMember={supporterMember} canAddLine={canAddLine} onClose={() => onOpenChange(false)} onDone={async () => { await onChanged(); setDone(true); onOpenChange(false) }} />
}

function EmailChangeForm({ current, supporterMember, canAddLine, onClose, onDone }: Pick<Props, 'current' | 'supporterMember' | 'canAddLine'> & { onClose: () => void; onDone: () => Promise<void> }) {
  const t = useTranslations('app.me')
  const te = useTranslations('app.emailChange')
  const ts = useTranslations('app.start')
  const [email, setEmail] = useState('')
  // コードを送ったあとの、送り先と、どこまで確かめたか
  const [sent, setSent] = useState<{ to: string; progress: EmailChangeProgress } | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(0)
  // コードを送り直したか。新しいアドレスのコードから入れる道は、送り直しても届かない人にだけ出す
  const [resent, setResent] = useState(false)
  // ログインし直したことで確かめたので、新しいアドレスのコードだけで変える
  const [onlyNew, setOnlyNew] = useState(() => new URLSearchParams(window.location.search).get('email') === 'change')
  // 読めないときは、今のアドレスでも確かめる側にする
  const fetchState = useCallback(() => (current ? apiFetch<ChangeState>('/api/me/email').catch(() => NOTHING) : Promise.resolve(NOTHING)), [current])
  const { data: state } = useLoad(fetchState)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  if (!state) return <Spinner />
  // SMS のコードで入るのは、メールが使えなくなった人だけなので、いつでもこちらにする
  const viaRelogin = state.confirmedBy !== null && (onlyNew || state.confirmedBy === 'PHONE')

  const errorText = (kind: EmailChangeError) =>
    kind === 'TAKEN' ? t('emailTaken')
      : kind === 'TOO_MANY' ? ts('tooMany')
        : kind === 'NEEDS_MFA' ? t('emailNeedsMfa')
          : kind === 'INVALID' ? ts('emailInvalid')
            : ts('sendFailed')

  const send = async (address: string | null) => {
    if (!address) {
      setError(ts('emailInvalid'))
      return
    }
    if (current && address === current.toLowerCase()) {
      setError(t('emailSame'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      let currentCodeSent = false
      if (viaRelogin) {
        await apiFetch('/api/me/email', { method: 'POST', json: { email: address } })
      } else {
        const { error: e } = await supabase.auth.updateUser({ email: address })
        if (e) {
          setError(errorText(emailChangeError(e)))
          return
        }
        if (current) currentCodeSent = (await apiFetch<ChangeState>('/api/me/email').catch(() => NOTHING)).currentCodeSent
      }
      setSent({ to: address, progress: startEmailChange(currentCodeSent) })
      setCode('')
      setCooldown(RESEND_SECONDS)
    } catch (e) {
      setError(e instanceof ApiError ? reloginErrorText(e) : ts('sendFailed'))
    } finally {
      setBusy(false)
    }
  }

  // /api/me/email(ほかの方法でログインし直した人)が断ったとき
  const reloginErrorText = (e: ApiError) => {
    if (e.code === 'CODE_WRONG') return ts('codeWrong')
    if (e.code === 'SAME') return t('emailSame')
    if (e.code === 'LOGIN_TOO_OLD' && state.confirmedBy) return te('reloginTooOld', { minutes: RELOGIN_FRESH_MINUTES, method: te(`methods.${state.confirmedBy}`) })
    return errorText(e.code === 'TAKEN' || e.code === 'TOO_MANY' || e.code === 'INVALID' ? e.code : e.code === 'MFA_REQUIRED' ? 'NEEDS_MFA' : 'FAILED')
  }

  const verify = async () => {
    if (!sent) return
    const recheck = codeToRecheck(sent.progress)
    const wrongText = recheck === 'CURRENT' ? te('codeWrongCurrent') : recheck === 'NEW' ? te('codeWrongNew') : ts('codeWrong')
    const token = code.replace(/\s/g, '')
    if (!/^\d{6,8}$/.test(token)) {
      setError(ts('codeInvalid'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (viaRelogin) {
        await apiFetch('/api/me/email', { method: 'PUT', json: { email: sent.to, code: token } })
        await onDone()
        return
      }
      const asked = sent.progress.steps[sent.progress.index]
      const { data, error: e } = await supabase.auth.verifyOtp({ email: asked === 'CURRENT' && current ? current : sent.to, token, type: 'email_change' })
      if (e) {
        if ((e.status ?? 0) >= 500) startOver(te('restartNeeded'))
        else setError(e.status === 429 ? ts('tooMany') : wrongText)
        return
      }
      // 変え終えるとセッションが返る。片方だけ確かめたときは返らない
      const next = advanceEmailChange(sent.progress, data.session !== null)
      // 画面のアドレスは /api/me が Auth から読み直す
      if (next === 'DONE') await onDone()
      else if (next === 'FAILED') startOver(te('restartNeeded'))
      else {
        setSent({ to: sent.to, progress: next })
        setCode('')
      }
    } catch (e) {
      // コードを確かめたあとで変えられなかった。コードはもう使えないので、送る所に戻す
      if (e instanceof ApiError && (e.code === 'RESTART' || e.code === 'TAKEN')) startOver(e.code === 'TAKEN' ? t('emailTaken') : te('restartNeeded'))
      else setError(e instanceof ApiError ? reloginErrorText(e) : wrongText)
    } finally {
      setBusy(false)
    }
  }

  // 新しいアドレスを直す・はじめから送り直す(書いたアドレスは残す)
  const startOver = (message: string | null = null) => {
    setSent(null)
    setCode('')
    setError(message)
  }

  const box = 'my-2 flex flex-col gap-4 rounded-tool bg-kinari p-4'
  const title = <SectionLabel>{current ? t('changeEmail') : t('addEmail')}</SectionLabel>
  const cancel = <Button variant="quiet" onClick={onClose}>{current ? te('stopChange') : t('cancel')}</Button>
  // 今のアドレスのメールを見られない人へ
  const lost = current && !viaRelogin && (
    <LostEmail state={state} supporterMember={supporterMember} canAddLine={canAddLine} onUseRelogin={() => { startOver(); setOnlyNew(true) }} />
  )

  if (!sent) {
    return (
      <form className={box} onSubmit={(e) => { e.preventDefault(); void send(normalizeEmail(email)) }}>
        {title}
        <TextField label={t('newEmail')} type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Lead className="[overflow-wrap:anywhere]">{!current ? te('noteFirst') : viaRelogin && state.confirmedBy ? te('noteRelogin', { method: te(`methods.${state.confirmedBy}`) }) : te('note', { current })}</Lead>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" variant="night" disabled={busy}>{ts('sendCode')}</Button>
        <div className="flex flex-col items-start">
          {lost}
          {cancel}
        </div>
      </form>
    )
  }

  const { steps, index } = sent.progress
  const step = steps[index]
  const asksCurrent = step === 'CURRENT'
  // 片方のコードが済んだあとに送り直すと、Auth は両方を初めからにする。そのときは「はじめから」と分かる言葉にする
  const canResend = index === 0
  return (
    <form key={step} className={box} onSubmit={(e) => { e.preventDefault(); void verify() }}>
      {title}
      {steps.length > 1 && <StepBar label={te('step', { step: index + 1, total: steps.length, name: asksCurrent ? te('stepCurrent') : te('stepNew') })} step={index + 1} total={steps.length} />}
      <Lead className="[overflow-wrap:anywhere]">
        {asksCurrent ? te('sentCurrent', { current: current ?? '' }) : te(index > 0 ? 'sentNew' : 'sentNewFirst', { email: sent.to })}
      </Lead>
      {asksCurrent && canResend && <Lead>{te('sentCurrentNext')}</Lead>}
      <TextField
        label={asksCurrent ? te('codeCurrent') : te('codeNew')}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={8}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
        className="max-w-[260px]"
      />
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" variant="night" disabled={busy}>{index + 1 < steps.length ? te('next') : current ? t('confirmEmailChange') : t('addEmail')}</Button>
      <div className="flex flex-col items-start">
        {canResend ? (
          <Button variant="quiet" disabled={cooldown > 0 || busy} onClick={() => { setResent(true); void send(sent.to) }}>
            {cooldown > 0 ? ts('resendIn', { seconds: cooldown }) : te('resend')}
          </Button>
        ) : (
          <Button variant="quiet" className="text-left" disabled={busy} onClick={() => startOver()}>{te('restart')}</Button>
        )}
        {/* 今のアドレスにコードが届かないとき(Auth の設定が false に戻っていて、前にやめた分の印だけが残っているなど)に、ここで止まらないように */}
        {canResend && asksCurrent && resent && <Button variant="quiet" className="text-left" disabled={busy} onClick={() => { setSent({ to: sent.to, progress: startEmailChange(false) }); setCode(''); setError(null) }}>{te('newFirst')}</Button>}
        {canResend && !asksCurrent && <Button variant="quiet" disabled={busy} onClick={() => startOver()}>{te('fixAddress')}</Button>}
        {asksCurrent && lost}
        {cancel}
      </div>
    </form>
  )
}

// 「今のアドレスのメールが見られない方」。押すと、その人に当てはまる行き先だけを同じ場所に開く
function LostEmail({ state, supporterMember, canAddLine, onUseRelogin }: { state: ChangeState; supporterMember: boolean; canAddLine: boolean; onUseRelogin: () => void }) {
  const te = useTranslations('app.emailChange')
  const locale = useLocale()
  const { signOut } = useSession()
  const [, setLastLogin] = useStoredValue(LAST_LOGIN_KEY)
  const [open, setOpen] = useState(false)
  const guide = lostEmailGuide({ ...state, supporterMember, canAddLine })
  // 日本語の LINE・Google の前後の空きは messages の側に入れてある(文の頭では表示されない)
  const names = (methods: ReloginMethod[]) => new Intl.ListFormat(locale, { type: 'disjunction' }).format(methods.map((m) => te(`methods.${m}`)))

  // ログアウトすると RequireMe がログインの画面へ送り、入ったあとはこの欄に戻る
  const relogin = () => {
    window.history.replaceState(null, '', RELOGIN_QUERY)
    // 海外や英語の画面でも、ログインの画面に LINE を出す
    if (state.ready.includes('LINE')) setLastLogin('line')
    void signOut()
  }
  const toLine = () => {
    const row = document.getElementById(LINE_ROW_ID)
    row?.scrollIntoView({ block: 'center' })
    row?.querySelector('button')?.focus({ preventScroll: true })
  }

  // お問い合わせを案内するのは、運営が本人か確かめられる支援団体のメンバーだけ
  const contact = <ButtonLink href="/contact" variant="quiet">{te('toContact')}</ButtonLink>
  // 電話番号は「追加」でなく「登録」なので、文を分ける
  const waitingLogins = state.waiting.filter((m) => m !== 'PHONE')

  return (
    <>
      <Button variant="quiet" className="text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{te('lost')}</Button>
      {open && (
        <div className="flex flex-col items-start gap-4 pb-2">
          {guide === 'CONFIRMED' && state.confirmedBy && (
            <>
              <Lead>{te('lostConfirmed', { method: te(`methods.${state.confirmedBy}`) })}</Lead>
              <Button variant="outline" onClick={onUseRelogin}>{te('useRelogin')}</Button>
            </>
          )}
          {/* ログアウトすると入れなくなる人がいるので、入れない方の案内を先に読んでもらい、ログアウトのボタンは最後に置く */}
          {guide === 'RELOGIN' && (
            <>
              <Lead>{te('lostRelogin', { methods: names(state.ready) })}</Lead>
              {supporterMember ? (
                <>
                  <Lead>{state.ready.length > 1 ? te('lostReloginCannotAny') : te('lostReloginCannot', { methods: names(state.ready) })}</Lead>
                  {contact}
                </>
              ) : (
                <>
                  <Lead>{te('lostCannotRelogin', { methods: names(state.ready) })}</Lead>
                  <Lead>{te('lostRejoin')}</Lead>
                </>
              )}
              <Lead>{te('lostReloginCan', { methods: names(state.ready), minutes: RELOGIN_FRESH_MINUTES })}</Lead>
              {state.ready.includes('PHONE') && <Lead>{te('lostReloginPhone')}</Lead>}
              <Button variant="outline" onClick={relogin}>{te('signOutAndRelogin')}</Button>
            </>
          )}
          {guide === 'MEMBER' && (
            <>
              <Lead>{te('lostMember')}</Lead>
              {contact}
            </>
          )}
          {guide === 'WAIT' && (
            <>
              {waitingLogins.length > 0 && <Lead>{te('lostWait', { methods: names(waitingLogins), days: METHOD_SETTLED_DAYS })}</Lead>}
              {state.waiting.includes('PHONE') && <Lead>{te('lostWaitPhone', { days: METHOD_SETTLED_DAYS })}</Lead>}
            </>
          )}
          {guide === 'ADD_LINE' && (
            <>
              <Lead>{te('lostAddLine', { days: METHOD_SETTLED_DAYS })}</Lead>
              <Lead>{te('lostAddLineAfter', { days: METHOD_SETTLED_DAYS })}</Lead>
              <Button variant="outline" onClick={toLine}>{te('toLine')}</Button>
              <Lead>{te('lostCannotWithoutLine', { rejoin: te('lostRejoin') })}</Lead>
            </>
          )}
          {guide === 'CANNOT' && (
            <>
              <Lead>{te('lostCannot')}</Lead>
              <Lead>{te('lostRejoin')}</Lead>
            </>
          )}
        </div>
      )}
    </>
  )
}
