// 申し出た個人の支え手の顔写真(#178 の 2)。その相談で本名を見ている人にだけ返す。
// 相談に入れない・本名が出ていない・写真がないは、どれも同じ 404(写真があるかどうかも分からない)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { resolveCaseAccess } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { namedIndividual } from '@/lib/server/individualIdentity'
import { facePhotoResponse } from '@/lib/server/facePhotos'

export async function GET(request: Request, { params }: { params: Promise<{ id: string; offerId: string }> }) {
  const { id, offerId } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id) || !isUuid(offerId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const access = await resolveCaseAccess(auth, id)
    if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
    return await facePhotoResponse(access ? await namedIndividual(access, offerId) : null)
  } catch (e) {
    console.error('[api/cases/offers/photo]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
