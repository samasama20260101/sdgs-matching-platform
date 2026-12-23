// 支え手向け利用規約の版が上がったときの同意し直し。成人の申告も一緒にもらう
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { canSupportNow } from '@/lib/faces'
import { recordSupporterConsent } from '@/lib/server/consents'
import { underSupporterAgeResponse } from '@/lib/server/supportAuth'
import { supporterConsentShape } from '@/lib/validation/person'

const schema = z.object(supporterConsentShape)

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!schema.safeParse(await request.json().catch(() => null)).success) return NextResponse.json({ error: '同意が必要です', code: 'CONSENT_REQUIRED' }, { status: 400 })
  if (!(await canSupportNow(auth.appUser.id))) return underSupporterAgeResponse()
  try {
    await recordSupporterConsent(auth.appUser.id)
  } catch (e) {
    console.error('[api/me/supporter-consent]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
