import 'server-only'

// 24 時間たっても申し出のない受付中の相談に、コーディネーターの一覧に回す印(escalated_at)を付け、運営に番号を知らせる。
// 毎日の処理(すべての相談)と、申し出がなくなった直後(その相談だけ。DB の settle_unsupported_cases が印を外したあと)の両方から呼ぶ。
// 直後にも行わないと、次の JST 2:00 まで一覧から消え、声かけもできない。同時に動いても、印を付けられた側だけが知らせる
import { supabaseAdmin } from '@/lib/supabase/server'
import { autoCloseCutoffs } from '@/lib/domain/schedule'
import { caseIdsWithOffers } from './coordinator'
import { notifyOps } from './opsNotify'

const BATCH_MAX = 500

export async function escalateUnmatchedCases(caseIds?: readonly string[]): Promise<number> {
  if (caseIds?.length === 0) return 0
  let waiting = supabaseAdmin.from('cases').select('id').eq('status', 'OPEN').is('escalated_at', null).lt('created_at', autoCloseCutoffs(new Date()).escalateBefore)
  if (caseIds) waiting = waiting.in('id', [...caseIds])
  const { data, error } = await waiting.limit(BATCH_MAX)
  if (error) throw error
  const ids = (data ?? []).map((c) => c.id as string)
  const offered = await caseIdsWithOffers(ids)
  const targets = ids.filter((id) => !offered.has(id))
  if (targets.length === 0) return 0
  const { data: marked, error: markError } = await supabaseAdmin
    .from('cases')
    .update({ escalated_at: new Date().toISOString() })
    .in('id', targets)
    .eq('status', 'OPEN')
    .is('escalated_at', null)
    .select('id, display_id')
  if (markError) throw markError
  const cases = (marked ?? []).map((c) => ({ caseId: c.id as string, displayId: c.display_id as string }))
  if (cases.length > 0) await notifyOps({ kind: 'UNMATCHED', cases }).catch((e) => console.error('[unmatchedCases] notify', e))
  return cases.length
}

// 応答のあと(after)で呼ぶ形。失敗しても、毎日の処理が拾う
export async function escalateSoon(caseIds: readonly string[]): Promise<void> {
  await escalateUnmatchedCases(caseIds).catch((e: unknown) => console.error('[unmatchedCases]', e))
}
