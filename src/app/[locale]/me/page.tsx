'use client'

// わたし(盤 17): 呼び名・地域・言語・年齢 / 知らせの受け取り方 / ログインの方法(メールアドレスの変更 #155、LINE をつなぐ・外す #181) / 支える側にもなる / 退会
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link, useRouter } from '@/i18n/navigation'
import { isAppLocale, localeLabels, withLocalePath } from '@/i18n/routing'
import { apiFetch, ApiError } from '@/lib/client/api'
import { countryName } from '@/lib/constants/countries'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useSession } from '@/components/app/SessionProvider'
import { Button, Card, choiceOff, choiceOn, cx, ErrorNote, Heading, SectionLabel, Tip, Toggle } from '@/components/app/ui'
import { useTextSize } from '@/lib/client/textSize'
import { TEXT_SIZES } from '@/lib/domain/textSize'
import { draftToPayload, profileDraftErrors, ProfileFields, type ProfileDraft } from '@/components/app/ProfileFields'
import type { MePerson } from '@/lib/client/meTypes'
import { Invitations } from '@/components/support/Invitations'
import { MfaGate } from '@/components/app/MfaGate'
import { LineLoginButton } from '@/components/app/LineLoginButton'
import { EmailChange } from '@/components/app/EmailChange'
import { supabase } from '@/lib/supabase/client'
import { useStoredValue } from '@/lib/client/storedValue'
import { LINE_ENABLED, startLineReauth, useOfferLineLogin } from '@/lib/client/lineLogin'
import { canUnlinkLine, LAST_LOGIN_KEY, LINE_PROVIDER } from '@/lib/domain/lineLogin'

const GOOGLE_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED === 'true'

function ProfileCard({ person, onSaved }: { person: MePerson; onSaved: () => Promise<void> }) {
  const t = useTranslations('app.me')
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<ProfileDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const start = () => {
    setDraft({
      displayName: person.displayName,
      age: person.age === null ? '' : String(person.age),
      country: person.country,
      regionCode: person.regionCode ?? '',
      municipalityCode: person.municipalityCode ?? '',
      locale: isAppLocale(person.locale) ? person.locale : 'ja',
    })
    setEditing(true)
  }

  const save = async () => {
    if (!draft) return
    const errs = profileDraftErrors(draft)
    if (errs.displayName || errs.age || errs.country) {
      setError(t('checkInput'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const payload = draftToPayload(draft)
      // 年齢は変えたときだけ送る(送るとその日が新しい基準日になる)
      const body = person.age === payload.age ? { ...payload, age: undefined } : payload
      await apiFetch('/api/me', { method: 'PATCH', json: body })
      await onSaved()
      setEditing(false)
      if (draft.locale !== person.locale) router.replace('/me', { locale: draft.locale })
    } catch {
      setError(t('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (editing && draft) {
    return (
      <Card className="flex flex-col gap-4 p-4">
        <ProfileFields draft={draft} onChange={setDraft} showErrors={Boolean(error)} />
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          <Button variant="night" disabled={busy} onClick={() => void save()} className="flex-1">{t('save')}</Button>
          <Button variant="outline" onClick={() => setEditing(false)}>{t('cancel')}</Button>
        </div>
      </Card>
    )
  }

  const place = [countryName(person.country, person.locale), person.municipalityName].filter(Boolean).join(' ')
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-lamp-soft text-t18 font-bold" aria-hidden>
        {person.displayName.slice(0, 1)}
      </span>
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="text-t16 font-bold">{person.displayName}</span>
        <span className="text-t12_5 text-mist">
          {place} ・ {isAppLocale(person.locale) ? localeLabels[person.locale] : person.locale} ・ {person.age === null ? t('ageUnknown') : t('ageYears', { age: person.age })}
        </span>
      </span>
      <Button variant="outline" onClick={start} className="min-h-[40px] px-3 text-t13">{t('edit')}</Button>
    </Card>
  )
}

function NotificationsCard({ hasEmail }: { hasEmail: boolean }) {
  const t = useTranslations('app.me')
  const [prefs, setPrefs] = useState<{ email: boolean; push: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    apiFetch<{ email: boolean; push: boolean }>('/api/me/notifications').then(setPrefs).catch(() => setError(t('loadFailed')))
  }, [t])
  const update = async (patch: Partial<{ email: boolean; push: boolean }>) => {
    if (!prefs) return
    const before = prefs
    setPrefs({ ...prefs, ...patch })
    try {
      await apiFetch('/api/me/notifications', { method: 'PATCH', json: patch })
    } catch {
      setPrefs(before)
      setError(t('saveFailed'))
    }
  }
  return (
    <Card className="flex flex-col gap-1 p-4">
      <div className="flex items-center justify-between">
        <span className="text-t15 font-bold">{t('notifications')}</span>
        <Tip kind="warn" label={t('notificationsTipLabel')}>{t('notificationsTip')}</Tip>
      </div>
      <div className="flex min-h-[48px] items-center justify-between">
        <span className="text-t14 font-bold">{t('inApp')}</span>
        <span className="text-t12 text-mist">{t('alwaysOn')}</span>
      </div>
      <Toggle checked={prefs?.email ?? false} disabled={!prefs} onChange={(v) => void update({ email: v })} label={t('email')} description={hasEmail ? t('emailNote') : t('emailNeedsAddress')} />
      {/* スマホへの通知は、使えるようになったら出す(準備中の行は出さない) */}
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}

// 文字の大きさ(引き続き考えることの 19、11/12)。端末に覚え、相談する側と支える側のどちらの画面にも効く
function TextSizeCard() {
  const t = useTranslations('app.me')
  const [size, choose] = useTextSize()
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <span className="text-t15 font-bold">{t('textSize')}</span>
        <Tip label={t('textSizeTipLabel')}>{t('textSizeTip')}</Tip>
      </div>
      <div role="radiogroup" aria-label={t('textSize')} className="grid grid-cols-2 gap-2">
        {TEXT_SIZES.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={size === k} onClick={() => choose(k)} className={cx('flex min-h-[56px] flex-col items-center justify-center rounded-[14px] px-2 font-bold', size === k ? choiceOn : choiceOff)}>
            <span className={k === 'large' ? 'text-t18' : 'text-t15'} aria-hidden>あ</span>
            <span className="text-t13">{t(`textSizes.${k}`)}</span>
          </button>
        ))}
      </div>
    </Card>
  )
}

// ログインの方法。メールアドレスは本人がここで変えられる(#155)。
// 電話番号の SMS で入り直した人は /me?email=change に着くので、変える欄を開いておく(ログインの画面の「メールアドレスが使えなくなった方」)
// LINE から戻ったときの知らせ。?line=linked・unlinked・cancelled と、つなごうとした LINE がほかのアカウントのもの(Supabase が戻り先に error_code を付ける)
type LineNotice = 'linked' | 'unlinked' | 'cancelled' | 'inUse' | 'failed' | 'suggest'

function readLineNotice(): LineNotice | null {
  if (typeof window === 'undefined') return null
  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const errorCode = query.get('error_code') ?? hash.get('error_code')
  if (errorCode === 'identity_already_exists') return 'inUse'
  if (errorCode || query.get('error') || hash.get('error')) return query.get('line') === 'linked' ? 'failed' : null
  const line = query.get('line')
  if (line === 'linked' || line === 'unlinked' || line === 'cancelled') return line
  // メールで入り直した人(はじめるの「前にメールアドレスで使っていた方」)。LINE をつなぐ欄を勧める
  if (line === 'link') return 'suggest'
  return null
}

// LINE をつなぐ・外す(#181)。外すときは LINE に入り直して権限を取り消す(/auth/line)。ほかのログインの方法がないと外せない
function LineRow({ loginMethods, residenceCountry }: { loginMethods: string[]; residenceCountry: string }) {
  const t = useTranslations('app.me')
  const locale = useLocale()
  const offer = useOfferLineLogin(residenceCountry)
  const [, setLastLogin] = useStoredValue(LAST_LOGIN_KEY)
  const [notice] = useState<LineNotice | null>(readLineNotice)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const linked = loginMethods.includes(LINE_PROVIDER)

  // つないで戻ったら、この端末で LINE を使ったと覚える(次から入口に LINE を出す)
  useEffect(() => {
    if (notice === 'linked' && linked) setLastLogin('line')
  }, [notice, linked, setLastLogin])

  if (!linked && !(LINE_ENABLED && offer)) return null

  const link = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.auth.linkIdentity({
      provider: LINE_PROVIDER,
      options: { redirectTo: `${window.location.origin}${withLocalePath(locale, '/me')}?line=linked` },
    })
    if (e) {
      setBusy(false)
      setError(t('lineFailed'))
    }
  }

  const unlink = async () => {
    setBusy(true)
    setError(null)
    try {
      await startLineReauth('unlink')
    } catch {
      setBusy(false)
      setError(t('lineFailed'))
    }
  }

  const noticeText = notice === 'linked' && linked ? t('lineLinked')
    : notice === 'unlinked' && !linked ? t('lineUnlinked')
      : notice === 'cancelled' ? t('lineCancelled')
        : notice === 'inUse' ? t('lineInUse')
          : notice === 'failed' ? t('lineFailed')
            : null

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-[44px] items-center justify-between gap-3 text-t14">
        <span>LINE</span>
        {linked ? (
          <span className="text-t12_5 text-mist">{t('linked')}</span>
        ) : (
          <LineLoginButton size="sm" busy={busy} onClick={() => void link()}>{t('linkLine')}</LineLoginButton>
        )}
      </div>
      {!linked && notice === 'suggest' && <p className="m-0 rounded-tool bg-lamp-faint p-3 text-t13 leading-[1.7] text-ink">{t('linkLineSuggest')}</p>}
      {!linked && <p className="m-0 text-t12_5 leading-[1.7] text-mist">{t('linkLineNote')}</p>}
      {noticeText && <p className={cx('m-0 text-t12_5 font-bold', notice === 'inUse' || notice === 'failed' ? 'text-coral-ink' : 'text-leaf')} role="status">{noticeText}</p>}
      {linked && (canUnlinkLine(loginMethods) ? (
        confirming ? (
          <div className="flex flex-col gap-3 rounded-tool bg-steel-faint p-3">
            <p className="m-0 text-t13 leading-[1.7] text-ink-soft">{t('unlinkLineConfirm')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="night" disabled={busy} onClick={() => void unlink()} className="flex-1">{t('unlinkLineYes')}</Button>
              <Button variant="outline" onClick={() => setConfirming(false)}>{t('cancel')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="quiet" className="self-start" onClick={() => setConfirming(true)}>{t('unlinkLine')}</Button>
        )
      ) : (
        <p className="m-0 text-t12_5 leading-[1.7] text-mist">{t('unlinkLineNeedsOther')}</p>
      ))}
      <ErrorNote>{error}</ErrorNote>
    </div>
  )
}

function LoginMethodsCard({ email, loginMethods, residenceCountry, onChanged }: { email: string | null; loginMethods: string[]; residenceCountry: string; onChanged: () => Promise<void> }) {
  const t = useTranslations('app.me')
  // セッションを読んでから描くので、サーバーの描画と食い違わない
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('email') === 'change')
  return (
    <Card className="flex flex-col gap-2 p-4">
      <div className="flex items-center justify-between">
        <span className="text-t15 font-bold">{t('loginMethods')}</span>
        <Tip label={t('loginMethodsTipLabel')}>{t('loginMethodsTip')}</Tip>
      </div>
      <div className="flex min-h-[44px] items-center justify-between gap-3 text-t14">
        <span className="shrink-0">{t('emailCode')}</span>
        <span className="min-w-0 break-all text-right text-t12_5 text-mist">{email ?? '—'}</span>
      </div>
      {/* LINE だけで入っている人はメールアドレスがない。招待と知らせのメールのために登録を勧める(#181) */}
      {!email && <p className="m-0 text-t12_5 leading-[1.7] text-mist">{t('noEmailNote')}</p>}
      <EmailChange current={email} open={open} onOpenChange={setOpen} onChanged={onChanged} />
      <LineRow loginMethods={loginMethods} residenceCountry={residenceCountry} />
      {(GOOGLE_ENABLED || loginMethods.includes('google')) && (
        <div className="flex min-h-[44px] items-center justify-between text-t14">
          <span>Google</span>
          <span className="text-t12_5 text-mist">{loginMethods.includes('google') ? t('linked') : t('notLinked')}</span>
        </div>
      )}
    </Card>
  )
}

// LINE がつながっている人は、LINE に入り直して権限を取り消してから退会する(#181、LINE ログイン開発ガイドラインの必須事項)。
// LINE に入れない人だけは、取り消さずに退会できる(LINE のアプリの「連動アプリ」から外せると案内する)
function WithdrawCard({ lineLinked }: { lineLinked: boolean }) {
  const t = useTranslations('app.me')
  const { signOut } = useSession()
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [noLine, setNoLine] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const errorText = (e: unknown) => (e instanceof ApiError && e.code === 'LAST_OWNER' ? t('withdrawLastOwner') : t('withdrawFailed'))
  const withdraw = async (skipLine = false) => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me/withdraw', { method: 'POST', json: skipLine ? { confirm: true, skipLine: true } : { confirm: true } })
      await signOut()
      router.replace('/')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const withdrawWithLine = async () => {
    setBusy(true)
    setError(null)
    try {
      await startLineReauth('withdraw')
    } catch (e) {
      setBusy(false)
      setError(errorText(e))
    }
  }
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <span className="text-t15 font-bold">{t('withdraw')}</span>
        <Tip kind="warn" label={t('withdrawTipLabel')}>{t('withdrawTip')}</Tip>
      </div>
      {confirming && lineLinked ? (
        <>
          <p className="m-0 text-t13 leading-[1.7] text-ink-soft">{t('withdrawConfirm')}</p>
          <p className="m-0 text-t13 leading-[1.7] text-ink-soft">{t('withdrawLineNote')}</p>
          <div className="flex gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void withdrawWithLine()} className="flex-1">{t('withdrawWithLine')}</Button>
            <Button variant="outline" onClick={() => { setConfirming(false); setNoLine(false) }}>{t('cancel')}</Button>
          </div>
          {noLine ? (
            <div className="flex flex-col gap-2 rounded-tool bg-steel-faint p-3">
              <p className="m-0 text-t12_5 leading-[1.7] text-ink-soft">{t('withdrawNoLineBody')}</p>
              <Button variant="danger" disabled={busy} onClick={() => void withdraw(true)}>{t('withdrawNoLineYes')}</Button>
            </div>
          ) : (
            <Button variant="quiet" className="self-start" onClick={() => setNoLine(true)}>{t('withdrawNoLine')}</Button>
          )}
        </>
      ) : confirming ? (
        <>
          <p className="m-0 text-t13 leading-[1.7] text-ink-soft">{t('withdrawConfirm')}</p>
          <div className="flex gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void withdraw()} className="flex-1">{t('withdrawYes')}</Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>{t('cancel')}</Button>
          </div>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="self-start min-h-[44px] text-t13 font-bold text-coral-ink underline">{t('withdraw')}</button>
      )}
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}

export default function MePage() {
  const t = useTranslations('app.me')
  const tMfa = useTranslations('app.mfa')
  const [mfaOpen, setMfaOpen] = useState(false)
  const { refresh, signOut, canSupport } = useSession()
  const router = useRouter()
  return (
    <RequireMe>
      {(me) => (
        <AppFrame>
          <Heading level={2}>{t('title')}</Heading>
          <Invitations />
          <ProfileCard person={me.person} onSaved={refresh} />
          <NotificationsCard hasEmail={Boolean(me.email)} />
          <TextSizeCard />

          <LoginMethodsCard email={me.email} loginMethods={me.loginMethods} residenceCountry={me.person.country} onChanged={refresh} />

          {/* 2つ目の確認は支え手の団体のメンバーが機微な相談を見るためのもの。相談のための団体だけの人には出さない(#131) */}
          {me.faces.organizations.some((o) => o.supporter) && (
            me.mfa.verified
              ? <Card className="p-4"><span className="text-t14 font-bold text-leaf">{tMfa('done')}</span></Card>
              : me.mfa.enrolled || mfaOpen
                ? <MfaGate purpose="member" onVerified={refresh} />
                : (
                  <Card className="flex flex-col gap-2 p-4">
                    <span className="text-t15 font-bold">{tMfa('card')}</span>
                    <span className="text-t12_5 text-mist">{tMfa('cardNote')}</span>
                    {/* 押したときだけ登録を始める(開いただけで因子を作らない) */}
                    <Button variant="outline" onClick={() => setMfaOpen(true)}>{tMfa('title')}</Button>
                  </Card>
                )
          )}

          <Card className="p-4">
            {canSupport ? (
              <Link href="/support" className="flex min-h-[48px] items-center justify-between text-t15 font-bold text-night no-underline">
                {t('toSupport')}<span aria-hidden>›</span>
              </Link>
            ) : (
              <Link href="/support/join" className="flex min-h-[48px] flex-col justify-center text-night no-underline">
                <span className="text-t15 font-bold">{t('becomeSupporter')}</span>
                <span className="text-t12 text-mist">{t('becomeSupporterNote')}</span>
              </Link>
            )}
          </Card>

          {/* ログインしたあとの画面から運営に届く道(最後のセーフティネット)。使ってみての意見もここから(#175) */}
          <Card className="p-4">
            <Link href="/contact" className="flex min-h-[48px] items-center justify-between text-t15 font-bold text-night no-underline">
              {t('toContact')}<span aria-hidden>›</span>
            </Link>
          </Card>

          <SectionLabel>{t('account')}</SectionLabel>
          <Button variant="outline" onClick={() => { void signOut().then(() => router.replace('/')) }}>{t('signOut')}</Button>
          <WithdrawCard lineLinked={me.loginMethods.includes(LINE_PROVIDER)} />
        </AppFrame>
      )}
    </RequireMe>
  )
}
