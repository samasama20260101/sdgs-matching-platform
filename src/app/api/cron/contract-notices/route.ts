// 契約の終わりが近いことを、契約の窓口のメールに知らせる(src/lib/server/contractNotices.ts)。毎日 JST 8:00
import { NextResponse } from 'next/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { sendContractEndNotices } from '@/lib/server/contractNotices'

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const sent = await sendContractEndNotices()
    if (sent > 0) console.log(`[cron] contract-notices sent=${sent}`)
    return NextResponse.json({ sent })
  } catch (e) {
    console.error('[cron] contract-notices', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
