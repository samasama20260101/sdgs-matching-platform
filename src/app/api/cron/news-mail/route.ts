// お知らせのメールの送り残しを続きから送る(#241)。運営が画面を閉じた・1 日に送れる数の上限に当たったとき
import { NextResponse } from 'next/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { resumeNewsMailings } from '@/lib/server/newsMail'

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const resumed = await resumeNewsMailings(60_000)
    if (resumed > 0) console.log(`[cron] news-mail resumed=${resumed}`)
    return NextResponse.json({ resumed })
  } catch (e) {
    console.error('[cron] news-mail', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
