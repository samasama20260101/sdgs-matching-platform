// 招待リンクを開いた団体に見せる、招いたコーディネーターの団体の名前(#212)。ログインしなくても読める
import { NextResponse } from 'next/server'
import { findInvite } from '@/lib/server/coordinatorInvites'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const invite = await findInvite(token)
    if (!invite) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ organizationName: invite.organizationName })
  } catch (e) {
    console.error('[api/public/invites]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
