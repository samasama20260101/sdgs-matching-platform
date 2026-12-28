// 主担当を引き継いだ支え手への知らせのうち、引き継いだ直後に送れなかった分・運営の操作などで移った分。JST 8:00〜20:00 に 1 時間ごと
import { NextResponse } from 'next/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { sendLeadNotices } from '@/lib/server/leadNotices'

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const handovers = await sendLeadNotices()
    if (handovers > 0) console.log(`[cron] lead-notices handovers=${handovers}`)
    return NextResponse.json({ handovers })
  } catch (e) {
    console.error('[cron] lead-notices', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
