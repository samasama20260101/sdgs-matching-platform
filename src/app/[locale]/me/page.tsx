'use client'

// わたし(盤 17): 呼び名・地域・言語・年齢 / 知らせの受け取り方 / ログインの方法(メールアドレスの変更 #155、LINE をつなぐ・外す #181) / 支える側にもなる / 退会
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Link, useRouter } from '@/i18n/navigation'
import { isAppLocale, localeLabels, withLocalePath } from '@/i18n/routing'
import { apiFetch, ApiError } from '@/lib/client/api'
import { countryName } from '@/lib/constants/countries'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useSession } from '@/components/app/SessionProvider'
import { Button, cx, ErrorNote, Facts, Heading, RowArrow, Rows, SectionLabel, Segmented, Tip, Toggle } from '@/components/app/ui'
import { LineIcon } from '@/components/app/LineIcon'
import { useTextSize } from '@/lib/client/textSize'
import { TEXT_SIZES } from '@/lib/domain/textSize'
import { draftToPayload, profileDraftErrors, ProfileFields, type ProfileDraft } from '@/components/app/ProfileFields'
import type { MeOrganizationFace, MePerson } from '@/lib/client/meTypes'
import { Invitations } from '@/components/support/Invitations'
import { MfaGate } from '@/components/app/MfaGate'
import { LineLoginButton } from '@/components/app/LineLoginButton'
import { EmailChange } from '@/components/app/EmailChange'
import { supabase } from '@/lib/supabase/client'
import { useStoredValue } from '@/lib/client/storedValue'
import { LINE_ENABLED, startLineReauth, useOfferLineLogin } from '@/lib/client/lineLogin'
import { canUnlinkLine, LAST_LOGIN_KEY, LINE_PROVIDER, lineNoticeOf } from '@/lib/domain/lineLogin'

const GOOGLE_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED === 'true'

// 設定のまとまり。名前と(あれば)説明の印を上に出し、項目を線で区切って並べる
function SettingSection({ title, tip, children }: { title: string; tip?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-2"><SectionLabel>{title}</SectionLabel>{tip}</div>
      {children}
    </section>
  )
}

// 設定の 1 行。左に項目の名前、右に今の値か操作
function SettingRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-[56px] items-center justify-between gap-4 py-2 text-body">
      <span className="flex items-center gap-2">{label}</span>
      {children}
    </li>
  )
}

function RowValue({ children }: { children: ReactNode }) {
  return <span className="min-w-0 text-right text-mist [overflow-wrap:anywhere]">{children}</span>
}

// ほかの画面への入口の行
function EntryRow({ href, note, children }: { href: string; note?: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex min-h-[56px] items-center justify-between gap-4 py-2 text-body text-ink no-underline hover:bg-kinari">
        <span className="flex flex-col">
          <span>{children}</span>
          {note && <span className="text-note text-mist">{note}</span>}
        </span>
        <RowArrow />
      </Link>
    </li>
  )
}

function ProfileRow({ person, onSaved }: { person: MePerson; onSaved: () => Promise<void> }) {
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
      <li className="flex flex-col gap-6 py-6">
        <ProfileFields draft={draft} onChange={setDraft} showErrors={Boolean(error)} />
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          <Button variant="night" disabled={busy} onClick={() => void save()} className="flex-1">{t('save')}</Button>
          <Button variant="outline" onClick={() => setEditing(false)}>{t('cancel')}</Button>
        </div>
      </li>
    )
  }

  const place = [countryName(person.country, person.locale), person.municipalityName].filter(Boolean).join(' ')
  return (
    <li className="flex items-center justify-between gap-4 py-4">
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-lead font-bold [overflow-wrap:anywhere]">{person.displayName}</span>
        <Facts>
          <span>{place}</span>
          <span>{isAppLocale(person.locale) ? localeLabels[person.locale] : person.locale}</span>
          <span>{person.age === null ? t('ageUnknown') : t('ageYears', { age: person.age })}</span>
        </Facts>
      </span>
      <Button variant="quiet" onClick={start} className="shrink-0">{t('edit')}</Button>
    </li>
  )
}

function NotificationsSection({ hasEmail }: { hasEmail: boolean }) {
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
    <SettingSection title={t('notifications')} tip={<Tip kind="warn" label={t('notificationsTipLabel')}>{t('notificationsTip')}</Tip>}>
      <Rows>
        <SettingRow label={t('inApp')}><RowValue>{t('alwaysOn')}</RowValue></SettingRow>
        <li className="py-2"><Toggle checked={prefs?.email ?? false} disabled={!prefs} onChange={(v) => void update({ email: v })} label={t('email')} description={hasEmail ? t('emailNote') : t('emailNeedsAddress')} /></li>
        {/* スマホへの通知は、使えるようになったら出す(準備中の行は出さない) */}
      </Rows>
      <ErrorNote>{error}</ErrorNote>
    </SettingSection>
  )
}

// 文字の大きさ(引き続き考えることの 19、11/12)。端末に覚え、相談する側と支える側のどちらの画面にも効く
function TextSizeRow() {
  const t = useTranslations('app.me')
  const [size, choose] = useTextSize()
  return (
    <SettingRow label={<>{t('textSize')}<Tip label={t('textSizeTipLabel')}>{t('textSizeTip')}</Tip></>}>
      <Segmented label={t('textSize')} value={size} onChange={choose} options={TEXT_SIZES.map((key) => ({ key, text: t(`textSizes.${key}`) }))} />
    </SettingRow>
  )
}

// ログインの方法。メールアドレスは本人がここで変えられる(#155)。
// 電話番号の SMS で入り直した人は /me?email=change に着くので、変える欄を開いておく(ログインの画面の「メールアドレスが使えなくなった方」)
// LINE から戻ったときの知らせ(lineNoticeOf)。クエリは useSearchParams で読む。/auth/line から画面の中の移動で
// 戻ると、最初の描画のときの window.location はまだ前の URL のことがあるため。ハッシュ(Supabase の error_code)は
// 外から戻ったときだけ付くので、window から読む
function readHash(): URLSearchParams {
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.hash.replace(/^#/, ''))
}

// LINE をつなぐ・外す(#181)。外すときは LINE に入り直して権限を取り消す(/auth/line)。ほかのログインの方法がないと外せない
function LineRow({ loginMethods, residenceCountry }: { loginMethods: string[]; residenceCountry: string }) {
  const t = useTranslations('app.me')
  const locale = useLocale()
  const offer = useOfferLineLogin(residenceCountry)
  const [, setLastLogin] = useStoredValue(LAST_LOGIN_KEY)
  const searchParams = useSearchParams()
  const [hash] = useState(readHash)
  const notice = lineNoticeOf(new URLSearchParams(searchParams.toString()), hash)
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
    <li className="flex flex-col gap-2 py-2">
      <div className="flex min-h-[40px] items-center justify-between gap-4 text-body">
        <span>LINE</span>
        {linked ? (
          <RowValue>{t('linked')}</RowValue>
        ) : (
          <LineLoginButton size="sm" busy={busy} onClick={() => void link()}>{t('linkLine')}</LineLoginButton>
        )}
      </div>
      {!linked && notice === 'suggest' && <p className="m-0 rounded-tool bg-kinari p-4 text-body leading-[1.7] text-ink">{t('linkLineSuggest')}</p>}
      {!linked && <p className="m-0 text-note leading-[1.7] text-mist">{t('linkLineNote')}</p>}
      {noticeText && <p className={cx('m-0 text-note', notice === 'inUse' || notice === 'failed' ? 'text-coral-ink' : 'text-leaf-ink')} role="status">{noticeText}</p>}
      {linked && (canUnlinkLine(loginMethods) ? (
        confirming ? (
          <div className="mb-2 flex flex-col gap-4 rounded-tool bg-kinari p-4">
            <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('unlinkLineConfirm')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="night" disabled={busy} onClick={() => void unlink()} className="flex-auto">{t('unlinkLineYes')}</Button>
              <Button variant="outline" className="flex-auto" onClick={() => setConfirming(false)}>{t('cancel')}</Button>
            </div>
          </div>
        ) : (
          <Button variant="quiet" className="self-start" onClick={() => setConfirming(true)}>{t('unlinkLine')}</Button>
        )
      ) : (
        <p className="m-0 text-note leading-[1.7] text-mist">{t('unlinkLineNeedsOther')}</p>
      ))}
      <ErrorNote>{error}</ErrorNote>
    </li>
  )
}

// mfaRow: 2つ目の確認の行(支援団体のメンバーだけ)。ログインの方法の最後に並べる
function LoginMethodsSection({ email, loginMethods, residenceCountry, onChanged, mfaRow }: { email: string | null; loginMethods: string[]; residenceCountry: string; onChanged: () => Promise<void>; mfaRow: ReactNode }) {
  const t = useTranslations('app.me')
  // セッションを読んでから描くので、サーバーの描画と食い違わない
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('email') === 'change')
  return (
    <SettingSection title={t('loginMethods')} tip={<Tip label={t('loginMethodsTipLabel')}>{t('loginMethodsTip')}</Tip>}>
      <Rows>
        <li className="flex flex-col gap-1 py-2">
          <div className="flex min-h-[40px] items-center justify-between gap-4 text-body">
            <span className="shrink-0">{t('emailCode')}</span>
            <RowValue>{email ?? '—'}</RowValue>
          </div>
          {/* LINE だけで入っている人はメールアドレスがない。招待と知らせのメールのために登録を勧める(#181) */}
          {!email && <p className="m-0 text-note leading-[1.7] text-mist">{t('noEmailNote')}</p>}
          <EmailChange current={email} open={open} onOpenChange={setOpen} onChanged={onChanged} />
        </li>
        <Suspense fallback={null}>
          <LineRow loginMethods={loginMethods} residenceCountry={residenceCountry} />
        </Suspense>
        {(GOOGLE_ENABLED || loginMethods.includes('google')) && (
          <SettingRow label="Google"><RowValue>{loginMethods.includes('google') ? t('linked') : t('notLinked')}</RowValue></SettingRow>
        )}
        {mfaRow}
      </Rows>
    </SettingSection>
  )
}

// やりとりの訳の同意(利用規約 第5条5項)。いつでも止められ、また同意できる
function TranslateRow({ on, onChanged }: { on: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations('app.me')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = async (agree: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch('/api/me/translate-consent', { method: 'PUT', json: { agree } })
      await onChanged()
    } catch {
      setError(t('translateFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="flex flex-col gap-2 py-4">
      <Toggle label={t('translate')} description={t('translateNote')} checked={on} disabled={busy} onChange={(v) => void change(v)} />
      <ErrorNote>{error}</ErrorNote>
    </li>
  )
}

// LINE がつながっている人は、LINE に入り直して権限を取り消してから退会する(#181、LINE ログイン開発ガイドラインの必須事項)。
// LINE に入れない人だけは、取り消さずに退会できる(LINE のアプリの「連動アプリ」から外せると案内する)
function Withdraw({ lineLinked }: { lineLinked: boolean }) {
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
  const tip = <Tip kind="warn" label={t('withdrawTipLabel')}>{t('withdrawTip')}</Tip>
  if (!confirming) {
    return (
      <>
        <div className="flex items-center gap-4">
          <Button variant="danger" onClick={() => setConfirming(true)}>{t('withdraw')}</Button>
          {tip}
        </div>
        <ErrorNote>{error}</ErrorNote>
      </>
    )
  }
  return (
    <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
      <div className="flex items-center gap-2"><SectionLabel>{t('withdraw')}</SectionLabel>{tip}</div>
      {lineLinked ? (
        <>
          <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('withdrawConfirm')}</p>
          <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('withdrawLineNote')}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void withdrawWithLine()} className="flex-auto">{t('withdrawWithLine')}</Button>
            <Button variant="outline" className="flex-auto" onClick={() => { setConfirming(false); setNoLine(false) }}>{t('cancel')}</Button>
          </div>
          {noLine ? (
            <div className="flex flex-col gap-4 border-t border-line pt-4">
              <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('withdrawNoLineBody')}</p>
              <Button variant="danger" disabled={busy} onClick={() => void withdraw(true)}>{t('withdrawNoLineYes')}</Button>
            </div>
          ) : (
            <Button variant="quiet" className="self-start" onClick={() => setNoLine(true)}>{t('withdrawNoLine')}</Button>
          )}
        </>
      ) : (
        <>
          <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('withdrawConfirm')}</p>
          <div className="flex gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void withdraw()} className="flex-1">{t('withdrawYes')}</Button>
            <Button variant="outline" onClick={() => setConfirming(false)}>{t('cancel')}</Button>
          </div>
        </>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  )
}

// 2つ目の確認は支え手の団体のメンバーが機微な相談を見るためのもの。相談のための団体だけの人には出さない(#131)
const isSupporterMember = (organizations: MeOrganizationFace[]) => organizations.some((o) => o.supporter)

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
          <Heading>{t('title')}</Heading>
          <Invitations />
          <Rows>
            <ProfileRow person={me.person} onSaved={refresh} />
            <TextSizeRow />
            <TranslateRow on={me.translateConsent} onChanged={refresh} />
          </Rows>
          <NotificationsSection hasEmail={Boolean(me.email)} />
          <LoginMethodsSection
            email={me.email}
            loginMethods={me.loginMethods}
            residenceCountry={me.person.country}
            onChanged={refresh}
            mfaRow={isSupporterMember(me.faces.organizations) && (me.mfa.verified ? (
              <li className="flex min-h-[56px] items-center gap-2 py-2 text-body text-leaf-ink"><LineIcon name="check" size={20} className="shrink-0" />{tMfa('done')}</li>
            ) : !me.mfa.enrolled && !mfaOpen && (
              <li className="flex flex-col gap-1 py-4">
                <span className="text-body">{tMfa('card')}</span>
                <span className="text-note leading-[1.7] text-mist">{tMfa('cardNote')}</span>
                {/* 押したときだけ登録を始める(開いただけで因子を作らない) */}
                <Button variant="outline" className="mt-2 self-start" onClick={() => setMfaOpen(true)}>{tMfa('title')}</Button>
              </li>
            ))}
          />
          {isSupporterMember(me.faces.organizations) && !me.mfa.verified && (me.mfa.enrolled || mfaOpen) && <MfaGate purpose="member" onVerified={refresh} />}

          <Rows>
            {canSupport
              ? <EntryRow href="/support">{t('toSupport')}</EntryRow>
              : <EntryRow href="/support/join" note={t('becomeSupporterNote')}>{t('becomeSupporter')}</EntryRow>}
            {/* ログインしたあとの画面から運営に届く道(最後のセーフティネット)。使ってみての意見もここから(#175) */}
            <EntryRow href="/contact">{t('toContact')}</EntryRow>
          </Rows>

          <section className="flex flex-col items-start gap-4">
            <SectionLabel>{t('account')}</SectionLabel>
            <Button variant="outline" onClick={() => { void signOut().then(() => router.replace('/')) }}>{t('signOut')}</Button>
            <Withdraw lineLinked={me.loginMethods.includes(LINE_PROVIDER)} />
          </section>
        </AppFrame>
      )}
    </RequireMe>
  )
}
