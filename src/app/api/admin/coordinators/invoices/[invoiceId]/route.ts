// 運営｜入金を記録する・取り消す(#212)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'

const schema = z.object({ paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() })

export async function PATCH(request: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(invoiceId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('coordinator_invoices').update({ paid_on: parsed.data.paidOn }).eq('id', invoiceId).select('id').maybeSingle()
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, action: 'admin.coordinator_payment', target_table: 'coordinator_invoices', target_id: invoiceId, metadata: parsed.data })
  return NextResponse.json({ ok: true })
}
