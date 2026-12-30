// 運営｜指標の仕分け(盤 51)。届けるときに AI が選んだ指標(v2 の初めの相談は本人が選んだ指標)を確定するか外す。運営が足すこともできる。
// 確定は取り消せる(UNDO。確かめ待ちに戻る)。
// 確定した指標だけが社会貢献の記録と地図に数えられる。解決済みの相談なら記録を付け直す(decide_case_indicator の中の record_case_resolution)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { optionsFor, type SubjectType } from '@/lib/domain/intake'
import { logAdminCaseExcerpts } from '@/lib/server/caseViewLog'

const decideSchema = z.object({
  caseId: z.string().uuid(),
  code: z.string().regex(/^\d{1,2}\.[0-9a-z]{1,2}\.\d{1,2}$/),
  decision: z.enum(['CONFIRM', 'REJECT', 'ADD', 'UNDO']),
})

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const { data: proposed, error } = await supabaseAdmin
    .from('case_indicators')
    .select('case_id, indicator_code, source, status, confidence, reason, created_at')
    .eq('status', 'PROPOSED')
    .order('created_at', { ascending: true })
    .limit(300)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  const caseIds = [...new Set((proposed ?? []).map((p) => p.case_id as string))].slice(0, 50)
  if (caseIds.length === 0) return NextResponse.json({ cases: [] })
  const [{ data: cases }, { data: confirmed }] = await Promise.all([
    supabaseAdmin.from('cases').select('id, display_id, title, status, subject_type, description_free, consultee_withdrawn_at').in('id', caseIds),
    supabaseAdmin.from('case_indicators').select('case_id, indicator_code, source').in('case_id', caseIds).eq('status', 'CONFIRMED'),
  ])
  // 本文の書き出しを返すので、並べた相談を残す
  if (!(await logAdminCaseExcerpts(auth.appUser.id, (cases ?? []).map((c) => c.display_id as string)))) {
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const text = (subject: string, code: string) => optionsFor(subject as SubjectType).find((o) => o.id === code)?.text ?? code
  return NextResponse.json({
    cases: (cases ?? []).map((c) => ({
      id: c.id,
      displayId: c.display_id,
      title: c.title,
      consulteeWithdrawn: c.consultee_withdrawn_at !== null,
      status: c.status,
      subjectType: c.subject_type,
      // 相談の時点の AI の要約は作らなくなった(#134)ので、本文の書き出しを出す
      summary: (c.description_free as string).slice(0, 200),
      proposed: (proposed ?? []).filter((p) => p.case_id === c.id).map((p) => ({ code: p.indicator_code, text: text(c.subject_type as string, p.indicator_code as string), source: p.source, confidence: p.confidence, reason: p.reason })),
      // 同じ番号を AI と運営の両方が挙げていたら、1 つにまとめる
      confirmed: (confirmed ?? []).filter((p, n, all) => p.case_id === c.id && all.findIndex((x) => x.case_id === c.id && x.indicator_code === p.indicator_code) === n).map((p) => ({ code: p.indicator_code, text: text(c.subject_type as string, p.indicator_code as string) })),
    })),
  })
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const parsed = decideSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { caseId, code, decision } = parsed.data
  if (decision === 'ADD') {
    // 足せるのは、その相談の種類の選択肢にある番号だけ(打ち間違いを、記録と地図に数えない)
    const { data: c, error } = await supabaseAdmin.from('cases').select('subject_type').eq('id', caseId).maybeSingle()
    if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!optionsFor(c.subject_type as SubjectType).some((o) => o.id === code)) {
      return NextResponse.json({ error: 'その番号の指標はありません', code: 'UNKNOWN_INDICATOR' }, { status: 400 })
    }
  }
  // 指標と、解決済みの相談の社会貢献の記録を、DB の中で一緒に変える(migrations/v2_39)
  const { data: result, error } = await supabaseAdmin.rpc('decide_case_indicator', { p_case_id: caseId, p_code: code, p_decision: decision, p_admin_id: auth.appUser.id })
  if (error) {
    console.error('[admin/indicators] decide', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const { changed, error: refused } = result as { changed?: number; error?: 'NOT_FOUND' }
  if (refused) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // もう決まっていた(二度押し・ほかの運営と重なった)なら、記録は残さない
  if (!changed) return NextResponse.json({ ok: true })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, action: 'admin.indicator_decide', target_table: 'cases', target_id: caseId, metadata: { code, decision } })
  return NextResponse.json({ ok: true })
}
