'use client'

// Google でログイン(#183)の画面側。決まりは src/lib/domain/googleLogin.ts、出す部品は src/components/app/GoogleLogin.tsx。
//   - NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED が true のときだけ出す。NEXT_PUBLIC_GOOGLE_CLIENT_ID があれば公式のボタン、なければ今までの signInWithOAuth
//   - 公式のスクリプトは、ログインの画面で部品を出したときにだけ読む(読んだだけで IP アドレスなどが Google に届くため)
import { useSyncExternalStore } from 'react'
import { supabase } from '@/lib/supabase/client'
import { isIosHomeScreenApp } from '@/lib/client/homeScreen'
import {
  GOOGLE_PENDING_KEY, googleCredentialOf, googleLoginMode, matchesNonce, parseGooglePending,
  type GoogleLoginMode, type GooglePending,
} from '@/lib/domain/googleLogin'

export const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ?? ''
const GOOGLE_ENABLED = process.env.NEXT_PUBLIC_GOOGLE_LOGIN_ENABLED === 'true'

const modeFor = (userAgent: string, iosHomeScreenApp: boolean) => googleLoginMode({ enabled: GOOGLE_ENABLED, clientId: GOOGLE_CLIENT_ID, userAgent, iosHomeScreenApp })
const subscribe = () => () => undefined

export function useGoogleLoginMode(): GoogleLoginMode {
  return useSyncExternalStore(subscribe, () => modeFor(navigator.userAgent, isIosHomeScreenApp()), () => modeFor('', false))
}

// ---- 公式のスクリプト ----
const SCRIPT_URL = 'https://accounts.google.com/gsi/client'
const SCRIPT_TIMEOUT_MS = 6_000

type GoogleIdApi = {
  initialize: (config: Record<string, unknown>) => void
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdApi } }
  }
}

let loading: { locale: string; api: Promise<GoogleIdApi> } | null = null

// スクリプトを読む(公式の決まりで、写しを置かずこのアドレスから読む)。読めなかったら次に呼んだときに読み直す。
// ボタンの文字の言語はスクリプトの hl で決まるので、画面の言語が変わったら読み直す
export function loadGoogleId(locale: string): Promise<GoogleIdApi> {
  if (loading?.locale === locale) return loading.api
  const api = new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = (reason: string) => {
      window.clearTimeout(timer)
      script.remove()
      if (loading?.locale === locale) loading = null
      reject(new Error(`google script: ${reason}`))
    }
    const timer = window.setTimeout(() => fail('timeout'), SCRIPT_TIMEOUT_MS)
    script.onload = () => {
      const loaded = window.google?.accounts?.id
      if (!loaded) return fail('no api')
      window.clearTimeout(timer)
      resolve(loaded)
    }
    script.onerror = () => fail('blocked')
    script.async = true
    script.src = `${SCRIPT_URL}?hl=${encodeURIComponent(locale)}`
    document.head.appendChild(script)
  })
  loading = { locale, api }
  return api
}

// ---- Google に行っているあいだの値(このタブの中だけ) ----
const TRIED_KEY = 'samasama.googleTried'

// 置けない端末では false。戻ってきたときに確かめられないので、公式のボタンを使わない
export function saveGooglePending(pending: GooglePending): boolean {
  try {
    window.sessionStorage.setItem(GOOGLE_PENDING_KEY, JSON.stringify(pending))
    return true
  } catch {
    return false
  }
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

// ボタンを押したが、まだログインできていないか(Google の画面から戻った・途中でうまくいかなかった)
export function googleTried(): boolean {
  return readSession(TRIED_KEY) !== null
}

// どの方法でもログインできたら false にする(次にログアウトしたとき、うまくいった人にまで案内を出さない)
export function setGoogleTried(tried: boolean) {
  try {
    if (tried) window.sessionStorage.setItem(TRIED_KEY, '1')
    else window.sessionStorage.removeItem(TRIED_KEY)
  } catch {
    // 覚えられなくても、押したあとの待ち時間で案内は出る
  }
}

export function readGooglePending(): GooglePending | null {
  return parseGooglePending(readSession(GOOGLE_PENDING_KEY))
}

let finishing: Promise<boolean> | null = null

// /auth/callback で、サーバーから渡された ID トークンを Supabase に渡してログインする。
// トークンはすぐアドレスから消し、元の値(nonce)も 1 回で捨てる。2 回呼ばれても(開発中の二重の実行)、処理は 1 回だけ
export function finishGoogleLogin(): Promise<boolean> {
  finishing ??= (async () => {
    const credential = googleCredentialOf(window.location.hash)
    const pending = readGooglePending()
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
    try {
      window.sessionStorage.removeItem(GOOGLE_PENDING_KEY)
    } catch {
      // 消せない端末では、そもそも置けていない
    }
    if (!credential || !pending || !(await matchesNonce(credential, pending.nonce))) return false
    const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: credential, nonce: pending.nonce })
    if (error) {
      console.warn('[google] sign-in:', error.code ?? error.status, error.message)
      return false
    }
    return true
  })().catch(() => false)
  return finishing
}
