// 運営｜団体に伝えたことを記録する・記録を取り消す。PATCH { told }
// だれが・いつは case_referrals(handled_by_user_id・handled_at)と audit_logs に残す。取り消すと行の記録は消え、audit_logs にだけ残る。
// 伝えたことは、相談者の画面に日付で出し、1 度だけ知らせる(notifyReferralTold)。
// 状態を見てから書き替えるので、続けて押しても・2 人が同時に押しても、記録は 1 回で、先の人の記録を書き替えない
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { mayTell } from '@/lib/domain/tellReferral'
import { notifyReferralTold } from '@/lib/server/referrals'

const patchSchema = z.object({ told: z.boolean() }).strict()

const serverError = (e: unknown) => {
  console.error('[api/admin/referrals/[referralId]]', e)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ referralId: string }> }) {
  const { referralId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(referralId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const { told } = parsed.data
  const me = auth.appUser.id

  const { data: referral, error } = await supabaseAdmin.from('case_referrals').select('id, case_id').eq('id', referralId).maybeSingle()
  if (error) return serverError(error)
  if (!referral) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: c, error: caseError } = await supabaseAdmin.from('cases').select('id, display_id, status, consultee_withdrawn_at').eq('id', referral.case_id).single()
  if (caseError) return serverError(caseError)
  // 終わった相談の記録を取り消しても、一覧には戻らない。伝えたことの記録は、伝えたあとに相談が終わっていても受ける
  if (!told && !mayTell(c)) return NextResponse.json({ error: '終了した相談です', code: 'CASE_ENDED' }, { status: 409 })

  const { data: changed, error: updateError } = await supabaseAdmin
    .from('case_referrals')
    .update(told ? { status: 'CONTACTED', handled_by_user_id: me, handled_at: new Date().toISOString() } : { status: 'CONSENTED', handled_by_user_id: null, handled_at: null })
    .eq('id', referralId)
    .eq('status', told ? 'CONSENTED' : 'CONTACTED')
    .select('id')
    .maybeSingle()
  if (updateError) return serverError(updateError)
  if (!changed) {
    const { data: now, error: nowError } = await supabaseAdmin.from('case_referrals').select('status, handled_by_user_id').eq('id', referralId).maybeSingle()
    if (nowError) return serverError(nowError)
    // 返事が届かずに押し直したときは、もう記録してある
    if (told ? now?.status === 'CONTACTED' && now.handled_by_user_id === me : now?.status === 'CONSENTED') return NextResponse.json({ ok: true })
    return NextResponse.json({ error: 'ほかの操作と重なりました', code: 'CONFLICT' }, { status: 409 })
  }
  const { error: logError } = await supabaseAdmin.from('audit_logs').insert({
    actor_user_id: me,
    action: told ? 'admin.referral_told' : 'admin.referral_told_undo',
    target_table: 'case_referrals',
    target_id: referralId,
    metadata: { display_id: c.display_id },
  })
  if (logError) console.error('[api/admin/referrals/[referralId]] audit:', logError)
  if (told) after(() => notifyReferralTold(referralId).catch((e: unknown) => console.error('[api/admin/referrals/[referralId]] notify:', e)))
  return NextResponse.json({ ok: true })
}
