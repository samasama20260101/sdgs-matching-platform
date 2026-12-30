'use client'

// ログイン状態と「マイページ」(/api/me)を全画面で共有する。1人1アカウントで「相談する / 支える」を切り替える(盤 03・04)。
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { isAuthRetryableFetchError, type Session } from '@supabase/supabase-js'
import { useLocale } from 'next-intl'
import { supabase } from '@/lib/supabase/client'
import { apiFetch, CONSENT_OUTDATED_EVENT } from '@/lib/client/api'
import { createMeLoader, type ReadyMe, type SessionState } from '@/lib/client/meLoader'
import type { MeResponse } from '@/lib/client/meTypes'
import { usePathname, useRouter } from '@/i18n/navigation'
import { isAppLocale } from '@/i18n/routing'
import { modeForPath, type AppMode } from '@/lib/client/appMode'
import { useKeepLocale } from '@/lib/client/keepLocale'
import { canRestoreLocale, LOCALE_RESTORED_KEY, samePagePath } from '@/lib/client/locale'
import { clearTabRecords, signOutEverywhere, signOutHere } from '@/lib/client/signOut'
import { useStoredValue } from '@/lib/client/storedValue'
import { followTappedNotice } from '@/lib/client/tappedNotice'
import { dropOthersPush, dropPush, endPush } from '@/lib/client/webPush'
import { canSupportAtAge } from '@/lib/domain/age'

export type Mode = AppMode

type SessionContextValue = {
  state: SessionState
  session: Session | null
  mode: Mode
  canSupport: boolean
  setMode: (mode: Mode) => void
  refresh: () => Promise<void>
  // keepDraft: 書いた相談を届けるために、別の方法・別のアカウントで入り直すとき。ほかでは書きかけの相談も消す
  signOut: (options?: { keepDraft?: boolean }) => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)
const MODE_KEY = 'samasama.mode'

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' })
  const [session, setSession] = useState<Session | null>(null)
  // 最後に選んだ立場(端末に覚える)。サーバーの描画と水和の最初の描画では「相談する」
  const [storedMode, storeMode] = useStoredValue(MODE_KEY)
  const mode: Mode = storedMode === 'support' ? 'support' : 'consult'
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const [loader] = useState(() => createMeLoader<Session>({
    readSession: async () => {
      try {
        const { data, error } = await supabase.auth.getSession()
        setSession(data.session)
        return { session: data.session, unreadable: isAuthRetryableFetchError(error) }
      } catch {
        return { session: null, unreadable: true }
      }
    },
    fetchMe: () => apiFetch<MeResponse>('/api/me'),
    endSession: () => signOutHere((options) => supabase.auth.signOut(options)),
    onState: setState,
  }))

  const { refresh } = loader

  useEffect(() => {
    void refresh()
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next)
      loader.onAuthEvent(event, next)
    })
    return () => sub.subscription.unsubscribe()
  }, [loader, refresh])

  // 開いているあいだに規約が変わった(API が同意を求めた)ときは、読み直して同意の画面を出す
  useEffect(() => {
    const onOutdated = () => void refresh()
    window.addEventListener(CONSENT_OUTDATED_EVENT, onOutdated)
    return () => window.removeEventListener(CONSENT_OUTDATED_EVENT, onOutdated)
  }, [refresh])

  // この端末のスマホへの通知を、ログインしている人のものだけにする(通知をオンにしたことのない端末では、何も起きない)
  const signedOut = state.status === 'anonymous'
  const pushUserId = state.status === 'ready' && state.me.webPush ? state.me.person.id : null
  useEffect(() => {
    if (signedOut) void dropPush()
    else if (pushUserId) void dropOthersPush()
  }, [signedOut, pushUserId])
  useEffect(() => (pushUserId ? followTappedNotice() : undefined), [pushUserId])

  // 本人が選んだ言語に合わせる(セッションのあいだ1回だけ。そのあとは画面の切り替えを優先する)
  useEffect(() => {
    if (state.status !== 'ready' || !canRestoreLocale(pathname)) return
    const preferred = state.me.person.locale
    if (!isAppLocale(preferred) || preferred === locale) return
    try {
      if (window.sessionStorage.getItem(LOCALE_RESTORED_KEY)) return
      window.sessionStorage.setItem(LOCALE_RESTORED_KEY, '1')
    } catch {
      return
    }
    router.replace(samePagePath(pathname), { locale: preferred })
  }, [state, locale, pathname, router])

  useKeepLocale()

  const canSupport = state.status === 'ready'
    && state.me.person.role === 'PERSON'
    && canSupportAtAge(state.me.person.age)
    // 相談のための団体だけの人は、支える側に切り替えない(#131)
    && (state.me.faces.organizations.some((o) => o.supporter) || state.me.faces.individual !== null)

  const setMode = useCallback((next: Mode) => storeMode(next), [storeMode])

  // 立場は開いている画面から決め、保存の値は両方で使う画面(マイページ)と入口のためだけに使う。
  // 開いている画面の立場を端末に覚えておく(端末の保存という外の仕組みに合わせる副作用)
  const shownMode: Mode = canSupport ? modeForPath(pathname, mode) : 'consult'
  useEffect(() => {
    if (canSupport && shownMode !== mode) storeMode(shownMode)
  }, [canSupport, shownMode, mode, storeMode])

  const value = useMemo<SessionContextValue>(() => ({
    state,
    session,
    mode: shownMode,
    canSupport,
    setMode,
    refresh,
    signOut: async ({ keepDraft = false } = {}) => {
      await endPush(pushUserId !== null)
      await signOutEverywhere((options) => supabase.auth.signOut(options))
      clearTabRecords(keepDraft)
      await loader.load(null)
    },
  }), [state, session, shownMode, canSupport, setMode, refresh, loader, pushUserId])

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession() {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}

export function useReadyMe(): ReadyMe | null {
  const { state } = useSession()
  return state.status === 'ready' ? state.me : null
}
