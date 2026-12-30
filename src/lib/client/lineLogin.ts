'use client'

// LINE でログイン(#181)の画面側。表示の条件は src/lib/domain/lineLogin.ts の shouldOfferLineLogin。
// スイッチは NEXT_PUBLIC_LINE_LOGIN_ENABLED(その環境の Supabase に custom:line と、サーバーに LINE_LOGIN_CHANNEL_* が要る)
import { useEffect, useState } from 'react'
import { useLocale } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { isIosHomeScreenApp } from '@/lib/client/homeScreen'
import { useStoredValue } from '@/lib/client/storedValue'
import type { Successors } from '@/lib/domain/withdraw'
import { LAST_LOGIN_KEY, LINE_IN_WINDOW, shouldOfferLineLogin } from '@/lib/domain/lineLogin'

export const LINE_ENABLED = process.env.NEXT_PUBLIC_LINE_LOGIN_ENABLED === 'true'

// 「LINEでログイン」を出すか。日本語の画面か、この端末で前に LINE で入ったときは、接続元の国を聞かずに出す。
// ログインのあと(「マイページ」)は、接続元でなく本人が答えた住んでいる国(residenceCountry)で決める
export function useOfferLineLogin(residenceCountry?: string | null): boolean {
  const locale = useLocale()
  const [lastLogin] = useStoredValue(LAST_LOGIN_KEY)
  const known = residenceCountry !== undefined
  const offeredWithoutGeo = LINE_ENABLED && shouldOfferLineLogin({ country: known ? residenceCountry : null, locale, usedLineBefore: lastLogin === 'line' })
  const [geoCountry, setGeoCountry] = useState<string | null>(null)
  useEffect(() => {
    if (!LINE_ENABLED || known || offeredWithoutGeo) return
    let alive = true
    apiFetch<{ country: string | null }>('/api/public/geo')
      .then((r) => { if (alive) setGeoCountry(r.country) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [known, offeredWithoutGeo])
  return offeredWithoutGeo || (LINE_ENABLED && !known && shouldOfferLineLogin({ country: geoCountry, locale, usedLineBefore: false }))
}

// LINE の画面へ移るときに足す指定。iPhone・iPad のホーム画面から開いたアプリでは、LINE のアプリに切り替えず、同じ窓の中で終える。
// ほか(ふつうのブラウザ・Android と PC のアプリ)では何も付けない(LINE のアプリの自動ログインのほうが、メールアドレスとパスワードを入力しなくて済む)
export const lineLoginParams = (): Record<string, string> | undefined => (isIosHomeScreenApp() ? LINE_IN_WINDOW : undefined)

// 退会・「LINE を外す」の前に LINE に入り直す。戻り先は /auth/line
const SUCCESSORS_KEY = 'samasama.withdrawSuccessors'
export async function startLineReauth(request: { action: 'unlink' } | { action: 'withdraw'; eraseContents: boolean; successors: Successors }): Promise<void> {
  const { url } = await apiFetch<{ url: string }>('/api/me/line/reauth', { method: 'POST', json: request.action === 'withdraw' ? { action: request.action, eraseContents: request.eraseContents } : request })
  // 次の管理者に選んだ人は、LINE から同じタブに戻ったときに使う(URL には載せない)
  if (request.action === 'withdraw') window.sessionStorage.setItem(SUCCESSORS_KEY, JSON.stringify(request.successors))
  const params = lineLoginParams()
  window.location.assign(params ? `${url}&${new URLSearchParams(params)}` : url)
}

// 退会の画面で選んだ次の管理者を取り出して消す。なければ空(サーバーが、選ばれていない団体があれば断る)
export function takeSuccessors(): Successors {
  const raw = window.sessionStorage.getItem(SUCCESSORS_KEY)
  window.sessionStorage.removeItem(SUCCESSORS_KEY)
  try {
    return raw ? (JSON.parse(raw) as Successors) : {}
  } catch {
    return {}
  }
}
