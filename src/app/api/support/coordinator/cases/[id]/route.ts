// コーディネーターが相談を開いた画面(#212): 相談者に提案した支援団体・登録している支援団体・声をかけた団体
import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/validation'
import { coordinatorCaseDetail, requireCoordinator } from '@/lib/server/coordinator'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const ctx = await requireCoordinator(request, new URL(request.url).searchParams.get('face'))
  if ('response' in ctx) return ctx.response
  try {
    const detail = await coordinatorCaseDetail(ctx, id)
    if (!detail) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(detail)
  } catch (e) {
    console.error('[api/support/coordinator/cases/:id]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
