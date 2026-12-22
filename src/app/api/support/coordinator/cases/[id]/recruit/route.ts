// 登録していない団体への連絡を運営に頼む(#212)。頼めるのは、その相談で提案した未登録の民間の団体だけ。
// 運営が団体に伝えるのは、相談の社会課題と都道府県だけ(相談の内容を伝えるのは、相談者が「運営から伝えてもらう」を選んだときだけ)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { askable, coordinatorCaseDetail, requireCoordinator } from '@/lib/server/coordinator'
import { notifyOps } from '@/lib/server/opsNotify'

const schema = z.object({ face: z.string(), entryId: z.string().uuid() })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const ctx = await requireCoordinator(request, body.data.face)
  if ('response' in ctx) return ctx.response
  try {
    const detail = await coordinatorCaseDetail(ctx, id)
    const entry = detail?.suggested.find((s) => s.entryId === body.data.entryId && s.kind === 'unregistered')
    if (!entry) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const state = await askable(id)
    if (state !== 'OK') return NextResponse.json({ error: 'この相談では頼めません', code: state }, { status: 409 })
    const { error } = await supabaseAdmin.from('coordinator_recruits').insert({ case_id: id, directory_entry_id: entry.entryId, coordinator_organization_id: ctx.organizationId, requested_by_user_id: ctx.userId })
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'もう頼んでいます', code: 'ALREADY' }, { status: 409 })
      throw error
    }
    const { data: c } = await supabaseAdmin.from('cases').select('display_id').eq('id', id).single()
    after(() => notifyOps({ kind: 'COORDINATOR_RECRUIT', caseId: id, displayId: (c?.display_id as string | undefined) ?? id, coordinatorName: ctx.rf.label, entryName: entry.name, entryPhone: entry.phone }).catch(() => undefined))
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[api/support/coordinator/recruit]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
