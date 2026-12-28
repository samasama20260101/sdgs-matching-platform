// 運営｜請求を記録する(#212)。請求書そのものは会計のソフトで出し、ここには金額と日付だけを残す
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const schema = z.object({ amountYen: z.number().int().positive().max(100_000_000), billedOn: day, dueOn: day }).refine((v) => v.billedOn <= v.dueOn)

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { data: contract } = await supabaseAdmin.from('coordinator_contracts').select('organization_id, status').eq('id', id).maybeSingle()
  if (!contract) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!['ACTIVE', 'ENDED'].includes(contract.status as string)) return NextResponse.json({ error: '契約を有効にしてから記録してください', code: 'WRONG_STATE' }, { status: 409 })
  const { data, error } = await supabaseAdmin.from('coordinator_invoices').insert({ contract_id: id, amount_yen: parsed.data.amountYen, billed_on: parsed.data.billedOn, due_on: parsed.data.dueOn, created_by_user_id: auth.appUser.id }).select('id').single()
  if (error) {
    console.error('[api/admin/coordinators/invoices]', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: contract.organization_id, action: 'admin.coordinator_invoice', target_table: 'coordinator_invoices', target_id: data.id, metadata: parsed.data })
  return NextResponse.json({ ok: true })
}
