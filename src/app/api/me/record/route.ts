// 社会貢献の記録があるかと、公開しているときの公開ページの番号。
// 「マイページ」から記録の画面への入口(団体を抜けて支える側の立場がなくなった人にも出す)と、公開の切り替えに使う。
// 規約に同意し直していない人にも返す(同意の画面で公開を止められるように)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { hasResolvedRecord } from '@/lib/server/contributions'
import { publicationToken } from '@/lib/server/recordPublications'

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  try {
    const [hasRecord, token] = await Promise.all([hasResolvedRecord(auth.appUser.id), publicationToken(auth.appUser.id)])
    return NextResponse.json({ hasRecord, token })
  } catch (e) {
    console.error('[api/me/record]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
