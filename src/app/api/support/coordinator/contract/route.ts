// 契約と支払い(#212)。POST: 本契約を申し込む(お試しのあいだ・更新) / PATCH: 契約の窓口を変える。どちらも管理の役割の人だけ
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireCoordinator } from '@/lib/server/coordinator'
import { contactSchema } from '@/lib/server/coordinatorInput'
import { loadContracts } from '@/lib/server/coordinatorSettings'
import { notifyOps } from '@/lib/server/opsNotify'

const invalid = () => NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
const serverError = (e: unknown) => {
  console.error('[api/support/coordinator/contract]', e)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

export async function POST(request: Request) {
  const body = z.object({ face: z.string() }).safeParse(await request.json().catch(() => null))
  if (!body.success) return invalid()
  const ctx = await requireCoordinator(request, body.data.face, { owner: true })
  if ('response' in ctx) return ctx.response
  try {
    const [latest] = (await loadContracts([ctx.organizationId])).get(ctx.organizationId) ?? []
    if (!latest) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data, error } = await supabaseAdmin.from('coordinator_contracts').insert({
      organization_id: ctx.organizationId, plan: 'ANNUAL', requested_by_user_id: ctx.userId,
      contact_department: latest.contact.department, contact_name: latest.contact.name, contact_email: latest.contact.email,
    }).select('id').single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'もう申し込んでいます', code: 'ALREADY_REQUESTED' }, { status: 409 })
      throw error
    }
    await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.apply', target_table: 'coordinator_contracts', target_id: data.id, metadata: { plan: 'ANNUAL' } })
    after(async () => {
      const { data: org } = await supabaseAdmin.from('organizations').select('display_id').eq('id', ctx.organizationId).single()
      await notifyOps({ kind: 'COORDINATOR_APPLICATION', organizationDisplayId: (org?.display_id as string | undefined) ?? '', name: ctx.rf.label, orgType: ctx.orgType, regionName: null }).catch(() => undefined)
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError(e)
  }
}

export async function PATCH(request: Request) {
  const body = z.object({ face: z.string(), contact: contactSchema }).safeParse(await request.json().catch(() => null))
  if (!body.success) return invalid()
  const ctx = await requireCoordinator(request, body.data.face, { owner: true })
  if ('response' in ctx) return ctx.response
  const { department, name, email } = body.data.contact
  // 使っている契約と、このあとの契約・申し込みの窓口をそろえる。終わった契約の記録は変えない
  const { error } = await supabaseAdmin.from('coordinator_contracts').update({ contact_department: department, contact_name: name, contact_email: email }).eq('organization_id', ctx.organizationId).in('status', ['ACTIVE', 'REQUESTED'])
  if (error) return serverError(error)
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: ctx.userId, organization_id: ctx.organizationId, action: 'coordinator.contact_update', target_table: 'coordinator_contracts' })
  return NextResponse.json({ ok: true })
}
