// 社会貢献の記録があるか。「わたし」から記録の画面への入口を出すかに使う(団体を抜けて支える側の立場がなくなった人にも出す)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { hasResolvedRecord } from '@/lib/server/contributions'

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  try {
    return NextResponse.json({ hasRecord: await hasResolvedRecord(auth.appUser.id) })
  } catch (e) {
    console.error('[api/me/record]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
