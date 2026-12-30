import 'server-only'

import type { User } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { tokenCheckOf } from '@/lib/domain/authCheck'
import { consentStatus, type ConsentStatus } from '@/lib/domain/consents'

// v2.0: 1人1アカウント。ロールは「人」(相談する・支える)と「運営」の2つだけ。
// 支える側の顔(団体の一員・個人の支え手)はロールでなく所属と支え手の登録で決まる(src/lib/faces.ts)。
export type AppRole = 'PERSON' | 'ADMIN'

export type ActiveAppUser = {
  id: string
  auth_user_id: string
  role: AppRole
  is_suspended: boolean | null
  locale: string
}

type RequireActiveUserOptions = {
  roles?: AppRole[]
  // 2段階認証(認証アプリのコード)まで済んだログインだけを通す。運営の API は必ず付ける
  requireMfa?: boolean
  // 規約が変わったあと、まだ同意し直していない人も通す(同意する・退会する・社会貢献の記録の公開を止める・公開ページの名前と顔写真を外す・自分の手伝いの応募を見る、取り下げる・スマホへの通知を止める API だけに付ける)
  allowOutdatedConsent?: boolean
}

type AuthSuccess = {
  token: string
  authUser: User
  appUser: ActiveAppUser
  consents: ConsentStatus
  aal: 'aal1' | 'aal2'
}

type AuthFailure = {
  response: NextResponse
}

export function getBearerToken(request: Request) {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return null
  return authHeader.replace('Bearer ', '').trim()
}

// トークンの中身。署名は呼び出し側で supabaseAdmin.auth.getUser により確かめたあとに読む
function tokenPayload(token: string): Record<string, unknown> {
  try {
    const payload = token.split('.')[1]
    if (!payload) return {}
    const json: unknown = JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
    return json && typeof json === 'object' ? json as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

// 2段階認証を済ませたか
export function readTokenAal(token: string): 'aal1' | 'aal2' {
  return tokenPayload(token).aal === 'aal2' ? 'aal2' : 'aal1'
}

// どの方法でいつ入ったか(読み方は src/lib/domain/accountEmail.ts の checkRelogin)
export function readTokenAmr(token: string): unknown {
  return tokenPayload(token).amr
}

function json(status: number, error: string, code?: string) {
  return { response: NextResponse.json(code ? { error, code } : { error }, { status }) }
}

// ログインしているか(users の行がまだなくてもよい)。はじめの質問の前に使う
export async function requireAuthUser(request: Request): Promise<{ token: string; authUser: User; aal: 'aal1' | 'aal2' } | AuthFailure> {
  const token = getBearerToken(request)
  if (!token) return json(401, 'Unauthorized')
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !user) {
    if (tokenCheckOf(error) === 'refused') return json(401, 'Invalid token')
    console.error('[auth] token check unavailable:', error)
    return json(503, 'ログインを確かめられませんでした', 'AUTH_UNAVAILABLE')
  }
  return { token, authUser: user, aal: readTokenAal(token) }
}

export async function requireActiveAppUser(
  request: Request,
  options: RequireActiveUserOptions = {}
): Promise<AuthSuccess | AuthFailure> {
  const auth = await requireAuthUser(request)
  if ('response' in auth) return auth

  const { data: appUser, error: appUserError } = await supabaseAdmin
    .from('users')
    .select('id, auth_user_id, role, is_suspended, locale, user_consents(document, version)')
    .eq('auth_user_id', auth.authUser.id)
    .maybeSingle()

  if (appUserError) {
    console.error('[auth] app user fetch error:', appUserError)
    return json(500, 'サーバーエラーが発生しました')
  }
  // はじめの質問がまだ(画面は /start へ案内する)
  if (!appUser) return json(404, 'User profile not found', 'ONBOARDING_REQUIRED')
  if (appUser.is_suspended) return json(403, 'Account suspended', 'SUSPENDED')

  const role = appUser.role === 'ADMIN' ? 'ADMIN' : appUser.role === 'PERSON' ? 'PERSON' : null
  if (!role) return json(403, 'Forbidden')
  if (options.roles && !options.roles.includes(role)) return json(403, 'Forbidden')
  if (options.requireMfa && auth.aal !== 'aal2') return json(403, 'MFA required', 'MFA_REQUIRED')
  const consents = consentStatus(appUser.user_consents ?? [])
  if (!options.allowOutdatedConsent && !consents.terms) return json(403, '利用規約とプライバシーポリシーへの同意が必要です', 'TERMS_CONSENT_REQUIRED')

  return {
    token: auth.token,
    authUser: auth.authUser,
    appUser: { id: appUser.id, auth_user_id: appUser.auth_user_id, role, is_suspended: appUser.is_suspended, locale: appUser.locale },
    consents,
    aal: auth.aal,
  }
}

// 運営の API の入口。2段階認証まで済んだログインだけを通す(HANDOFF の申し送り 1)
export function requireAdmin(request: Request) {
  return requireActiveAppUser(request, { roles: ['ADMIN'], requireMfa: true })
}
