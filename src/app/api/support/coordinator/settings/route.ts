// コーディネーターの画面「設定」(#212)。GET: チーム・メンバー・朝のメール・契約 / PATCH: 朝のメールを受け取るか(本人の分だけ)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireCoordinator } from '@/lib/server/coordinator'
import { loadSettings } from '@/lib/server/coordinatorSettings'

export async function GET(request: Request) {
  const ctx = await requireCoordinator(request, new URL(request.url).searchParams.get('face'))
  if ('response' in ctx) return ctx.response
  try {
    return NextResponse.json(await loadSettings(ctx))
  } catch (e) {
    console.error('[api/support/coordinator/settings]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const body = z.object({ face: z.string(), mailEnabled: z.boolean() }).safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const ctx = await requireCoordinator(request, body.data.face)
  if ('response' in ctx) return ctx.response
  const { error } = await supabaseAdmin.from('organization_memberships').update({ coordinator_mail_enabled: body.data.mailEnabled }).eq('organization_id', ctx.organizationId).eq('user_id', ctx.userId)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
