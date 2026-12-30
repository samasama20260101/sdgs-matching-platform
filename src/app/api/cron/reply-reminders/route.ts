// 支え手への返事のリマインド(#241)。JST 8:00〜20:00 に 1 時間ごと。24 時間返事がないときに 1 回、3 営業日を過ぎたら 1 日 1 回
import { NextResponse } from 'next/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { sendReplyReminders } from '@/lib/server/replyReminders'

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const result = await sendReplyReminders()
    console.log(`[cron] reply-reminders waiting=${result.waiting} targets=${result.targets} sent=${result.sent}`)
    return NextResponse.json(result)
  } catch (e) {
    console.error('[cron] reply-reminders', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
