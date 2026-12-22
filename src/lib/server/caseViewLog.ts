import 'server-only'

// 運営が相談の本文を開いたことを audit_logs に残す(利用規約 第4条6項「確認の履歴を記録する」・プライバシーポリシー 第10条)。
// 残すのは、だれが・いつ・どの相談を・どの画面で開いたかだけ。題も本文も残さない。
// 残せなかったときは本文を返さない(記録のない閲覧を作らない)ので、呼び出し側は false のとき 500 にする。
// 運営の API で本文(cases.description_free・case_addenda)を返すものを足すときは、必ずここを通す
import { supabaseAdmin } from '@/lib/supabase/server'

// 相談の画面(/admin/cases/[id])で 1 件を開いた
export async function logAdminCaseView(actorUserId: string, c: { id: string; displayId: string }): Promise<boolean> {
  return insert({ actor_user_id: actorUserId, action: 'admin.case_view', target_table: 'cases', target_id: c.id, metadata: { display_id: c.displayId } })
}

// 本文の書き出しが並ぶ一覧(指標の仕分け)を開いた。1 回の表示を 1 行にし、並んだ相談の番号をまとめて残す
export async function logAdminCaseExcerpts(actorUserId: string, displayIds: string[]): Promise<boolean> {
  if (displayIds.length === 0) return true
  return insert({ actor_user_id: actorUserId, action: 'admin.case_excerpts_view', target_table: 'cases', metadata: { display_ids: displayIds } })
}

async function insert(row: Record<string, unknown>): Promise<boolean> {
  const { error } = await supabaseAdmin.from('audit_logs').insert(row)
  if (error) console.error('[caseViewLog]', error)
  return !error
}
