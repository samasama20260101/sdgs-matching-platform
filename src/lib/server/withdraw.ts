import 'server-only'

// 退会(v2.0)の本体。DB の withdraw_person が記録・所属・相談・個人情報をまとめて片付け、続けて Auth のアカウント(メール)を消す。
// /api/me/withdraw(LINE がつながっていない人・LINE に入れない人)と /api/me/line/complete(LINE に入り直した人)の両方から使う。
// LINE の権限の取り消しは、withdraw_person が通ったあと・Auth のアカウントを消す前に呼び出し側が行う
import { supabaseAdmin } from '@/lib/supabase/server'

export type WithdrawStart = { ok: true } | { ok: false; code: 'LAST_OWNER' | 'FAILED' | 'SERVER'; detail?: string }

export async function startWithdraw(appUserId: string): Promise<WithdrawStart> {
  const { data, error } = await supabaseAdmin.rpc('withdraw_person', { p_user_id: appUserId })
  if (error) {
    console.error('[withdraw] rpc:', error)
    return { ok: false, code: 'SERVER' }
  }
  const result = data as { ok?: boolean; error?: string }
  if (result.error === 'LAST_OWNER') return { ok: false, code: 'LAST_OWNER' }
  if (!result.ok) return { ok: false, code: 'FAILED', detail: result.error }
  return { ok: true }
}

// 記録を残し、メールを Auth から消す(users の行は伏せた形で残る。相談の相手の画面で「退会した人」と出る)
export async function finishWithdraw(appUserId: string, authUserId: string, metadata: Record<string, unknown>): Promise<void> {
  await supabaseAdmin.from('audit_logs').insert({
    actor_user_id: appUserId,
    action: 'person.withdraw',
    target_table: 'users',
    target_id: appUserId,
    metadata,
  })
  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(authUserId)
  if (deleteError) console.error('[withdraw] auth delete:', deleteError)
}
