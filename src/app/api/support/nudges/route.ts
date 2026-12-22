// 支える｜ホーム: コーディネーターから声がかかった相談(#212)
import { NextResponse } from 'next/server'
import { requireFace } from '@/lib/server/supportAuth'
import { receivedNudges } from '@/lib/server/coordinator'

export async function GET(request: Request) {
  const auth = await requireFace(request, new URL(request.url).searchParams.get('face'))
  if ('response' in auth) return auth.response
  try {
    return NextResponse.json({ nudges: await receivedNudges(auth.rf) })
  } catch (e) {
    console.error('[api/support/nudges]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
