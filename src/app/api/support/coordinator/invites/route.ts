// 支援団体の招待リンク(#212)。POST: 作る(使えるものがあれば同じリンク) / GET: 招待から申し込んだ団体
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCoordinator } from '@/lib/server/coordinator'
import { invitedOrgs, inviteFor } from '@/lib/server/coordinatorInvites'

const serverError = (e: unknown) => {
  console.error('[api/support/coordinator/invites]', e)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

export async function GET(request: Request) {
  const ctx = await requireCoordinator(request, new URL(request.url).searchParams.get('face'))
  if ('response' in ctx) return ctx.response
  try {
    return NextResponse.json({ organizations: await invitedOrgs(ctx.organizationId) })
  } catch (e) {
    return serverError(e)
  }
}

export async function POST(request: Request) {
  const body = z.object({ face: z.string() }).safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const ctx = await requireCoordinator(request, body.data.face)
  if ('response' in ctx) return ctx.response
  try {
    return NextResponse.json(await inviteFor(ctx.organizationId, ctx.userId))
  } catch (e) {
    return serverError(e)
  }
}
