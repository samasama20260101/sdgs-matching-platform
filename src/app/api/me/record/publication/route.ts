// 社会貢献の記録を公開する(PUT)・公開を止める(DELETE)。
// 公開するには、規約への同意・18歳以上・解決した記録が 1 件以上要る。止めるのは、同意・年齢・立場によらず、いつでもできる
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { canSupportNow } from '@/lib/faces'
import { hasResolvedRecord } from '@/lib/server/contributions'
import { publishRecord, unpublishRecord } from '@/lib/server/recordPublications'
import { ownRecordBlocked } from '@/lib/server/supportAuth'

export async function PUT(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  try {
    const blocked = await ownRecordBlocked(auth)
    if (blocked) return blocked
    if (!(await canSupportNow(auth.appUser.id))) return NextResponse.json({ error: '記録を公開できるのは18歳からです', code: 'UNDER_AGE' }, { status: 403 })
    if (!(await hasResolvedRecord(auth.appUser.id))) return NextResponse.json({ error: '公開できる記録がまだありません', code: 'NO_RECORD' }, { status: 409 })
    return NextResponse.json({ token: await publishRecord(auth.appUser.id) })
  } catch (e) {
    console.error('[api/me/record/publication] publish', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  try {
    await unpublishRecord(auth.appUser.id)
    return NextResponse.json({ token: null })
  } catch (e) {
    console.error('[api/me/record/publication] stop', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
