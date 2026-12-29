// 「わたしの社会貢献」で、届いた解決と「ありがとう」を見せ終えた印を進める(users.contributions_seen_at)。
// 受け取るのは、記録の返事に入れた unseen.until(その人の行の数)だけ。時刻は本人の行から決めるので、未来の時刻も、ほかの人の番号も受け付けない(lights.ts の seenAt)。
// 前の印より古いものを送られても、印は戻らない。途中で届いた分は印の後に残り、次に開いたときに見せる
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { loadContributions, markContributionsSeen } from '@/lib/server/contributions'
import { ownRecordBlocked } from '@/lib/server/supportAuth'
import { seenAt } from '@/lib/domain/lights'

const schema = z.strictObject({ until: z.number().int().positive() })

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  const parsed = schema.safeParse(await request.json().catch(() => null))
  try {
    const blocked = await ownRecordBlocked(auth)
    if (blocked) return blocked
    const at = parsed.success ? seenAt(await loadContributions(auth.appUser.id), parsed.data.until) : null
    if (at === null) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
    await markContributionsSeen(auth.appUser.id, at)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[api/support/contributions/seen]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
