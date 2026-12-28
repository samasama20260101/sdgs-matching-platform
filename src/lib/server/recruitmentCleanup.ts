import 'server-only'

// 手伝いの日から 90 日たった募集の、応募の写しとやりとりを消す(#242。プライバシーポリシー 第12条1項)。毎日の処理から呼ぶ。
// 募集の中身・応募の状態・社会貢献の記録は残す。日付の境目は DB(erase_finished_recruitments、v2_46)が日本時間で決める。
// 1 回の呼び出しごとに済むので、途中で止まっても次の日が続ける。入口(RECRUITMENTS_OPEN)が閉じていても動かす
import { supabaseAdmin } from '@/lib/supabase/server'
import { retryDeadlock } from './retryDeadlock'

const BATCH = 200
// 1 日に片付ける上限(50 回 = 1 万件)。返す数がおかしくても、止まらなくならないように
const MAX_ROUNDS = 50

export async function eraseFinishedRecruitments(): Promise<number> {
  let erased = 0
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { data, error } = await retryDeadlock(() => supabaseAdmin.rpc('erase_finished_recruitments', { p_limit: BATCH }))
    if (error) throw error
    erased += data as number
    if ((data as number) < BATCH) break
  }
  return erased
}
