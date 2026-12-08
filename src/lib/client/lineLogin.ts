'use client'

// LINE でログイン(#181)の画面側。表示の条件は src/lib/domain/lineLogin.ts の shouldOfferLineLogin。
// スイッチは NEXT_PUBLIC_LINE_LOGIN_ENABLED(その環境の Supabase に custom:line と、サーバーに LINE_LOGIN_CHANNEL_* が要る)
import { useEffect, useState } from 'react'
import { useLocale } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useStoredValue } from '@/lib/client/storedValue'
import { LAST_LOGIN_KEY, shouldOfferLineLogin, type LineReauthAction } from '@/lib/domain/lineLogin'

export const LINE_ENABLED = process.env.NEXT_PUBLIC_LINE_LOGIN_ENABLED === 'true'

// 「LINEでログイン」を出すか。日本語の画面か、この端末で前に LINE で入ったときは、接続元の国を聞かずに出す。
// ログインのあと(「わたし」)は、接続元でなく本人が答えた住んでいる国(residenceCountry)で決める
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

// 退会・「LINE を外す」の前に LINE に入り直す。戻り先は /auth/line
export async function startLineReauth(action: LineReauthAction): Promise<void> {
  const { url } = await apiFetch<{ url: string }>('/api/me/line/reauth', { method: 'POST', json: { action } })
  window.location.assign(url)
}
