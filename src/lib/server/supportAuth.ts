import 'server-only'

// 支える側の API の入口: ログイン → 顔(face=org:<id> / individual)を確かめる
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { canSupportNow } from '@/lib/faces'
import type { CaseBlocked } from './caseAccess'
import { parseFaceParam, resolveFace, type ResolvedFace } from './supportCases'

export function underSupporterAgeResponse() {
  return NextResponse.json({ error: '支える側として活動できるのは18歳からです', code: 'UNDER_SUPPORTER_AGE' }, { status: 403 })
}

// 支え手向け利用規約が変わったあと、まだ同意し直していない人
export function supporterConsentResponse() {
  return NextResponse.json({ error: '支え手向け利用規約への同意が必要です', code: 'SUPPORTER_CONSENT_REQUIRED' }, { status: 403 })
}

// 相談を開く前に済ませることがあるとき(caseAccess.ts の BLOCKED)。画面は code を見て、同意の画面か2つ目の確認の案内を出す
export function caseBlockedResponse(blocked: CaseBlocked) {
  return blocked.reason === 'CONSENT'
    ? supporterConsentResponse()
    : NextResponse.json({ error: '2つ目の確認が必要です', code: 'MFA_REQUIRED' }, { status: 403 })
}

export async function requireFace(request: Request, faceParam: string | null): Promise<{ userId: string; rf: ResolvedFace } | { response: NextResponse }> {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth
  const key = parseFaceParam(faceParam)
  if (!key) return { response: NextResponse.json({ error: '立場を選んでください', code: 'FACE_REQUIRED' }, { status: 400 }) }
  const [rf, allowed] = await Promise.all([resolveFace(auth.appUser.id, key, auth.aal).catch(() => null), canSupportNow(auth.appUser.id)])
  if (!rf) return { response: NextResponse.json({ error: 'Forbidden', code: 'NOT_YOUR_FACE' }, { status: 403 }) }
  // あとから年齢を直して18歳未満になった人も、ここで止まる
  if (!allowed) return { response: underSupporterAgeResponse() }
  if (!auth.consents.supporter) return { response: supporterConsentResponse() }
  return { userId: auth.appUser.id, rf }
}
