// 運営｜解決した相談の要約(ナレッジ。11/5)。よい取り組みはモデルケースの印を付ける
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { casesWithOutcome } from '@/lib/server/caseAddenda'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const { data, error } = await supabaseAdmin
    .from('case_summaries')
    .select('case_id, content, actions, aftermath, source, is_model_case, includes_outcome, created_at, cases(display_id, subject_type)')
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  const rows = data ?? []
  // 要約に使っていない経過がある相談(運営が見直したあとに書かれた・作り直しがまだ)。中身は返さない(読むのは相談の画面で、開いた記録が残る)
  try {
    const unused = await casesWithOutcome(rows.filter((s) => !s.includes_outcome).map((s) => s.case_id as string))
    return NextResponse.json({ summaries: rows.map((s) => ({ ...s, outcome_unused: unused.has(s.case_id as string) })) })
  } catch (e) {
    console.error('[api/admin/summaries]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

const patchSchema = z.object({ caseId: z.string().uuid(), isModelCase: z.boolean() })

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { error } = await supabaseAdmin.from('case_summaries').update({ is_model_case: parsed.data.isModelCase, reviewed_by_user_id: auth.appUser.id, reviewed_at: new Date().toISOString() }).eq('case_id', parsed.data.caseId)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
