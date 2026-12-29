// 運営｜会社の掲載をやめる・戻す(#207)。PATCH { action: 'HIDE', reason } | { action: 'SHOW' }
// 同じ会社は、種類と地域がいくつあってもまとめて変わる。止めた会社は、一覧を取り込み直しても戻らない。だれが・なぜは audit_logs に残す(残せなければ logged: false)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { companyListingsEnabled } from '@/lib/companyListingsEnabled'
import { HIDE_REASON_MAX } from '@/lib/domain/companyServices'
import { setCompanyHidden } from '@/lib/server/companyListings'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('HIDE'), reason: z.string().transform((v) => v.trim()).pipe(z.string().min(1).max(HIDE_REASON_MAX)) }),
  z.object({ action: z.literal('SHOW') }),
])

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!companyListingsEnabled()) return notFound()
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return notFound()
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  try {
    const result = await setCompanyHidden(id, body.data.action === 'HIDE' ? body.data.reason : null, auth.appUser.id)
    return result === null ? notFound() : NextResponse.json({ ok: true, ...result })
  } catch (e) {
    console.error('[api/admin/companies/:id]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
