// 合う相談を支え手に知らせる朝のメール。JST 8:00 に 1 日 1 回(土日・年末年始も。2026-12-28 岡本さん)
import { NextResponse } from 'next/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { sendMatchMail } from '@/lib/server/matchMail'

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const result = await sendMatchMail()
    console.log(`[cron] match-mail cases=${result.cases} targets=${result.targets} sent=${result.sent}`)
    return NextResponse.json(result)
  } catch (e) {
    console.error('[cron] match-mail', e)
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}
