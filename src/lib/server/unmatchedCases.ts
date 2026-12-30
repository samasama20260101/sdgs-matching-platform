import 'server-only'

// 24 時間たっても申し出のない受付中の相談に、コーディネーターの一覧に回す印(escalated_at)を付け、運営に番号を知らせる。
// 毎日の処理(すべての相談)と、申し出がなくなった直後(その相談だけ。DB の settle_unsupported_cases が印を外したあと)の両方から呼ぶ。
// 直後にも行わないと、次の JST 2:00 まで一覧から消え、声かけもできない。同時に動いても、印を付けられた側だけが知らせる。
// 申し出が残ったまま選べなくなった(相談が機微になった・支え手の利用が止まった)ときは、DB は印を外さない。
// 前の印よりあとに申し出のあった相談なら、印を付け直して、もう一度知らせる
import { supabaseAdmin } from '@/lib/supabase/server'
import { autoCloseCutoffs } from '@/lib/domain/schedule'
import { caseIdsWithOffers } from './coordinator'
import { allRows, byIds } from './readAll'
import { notifyOps } from './opsNotify'

const BATCH_MAX = 500

type Marked = { id: string; display_id: string }

export async function escalateUnmatchedCases(caseIds?: readonly string[]): Promise<number> {
  if (caseIds?.length === 0) return 0
  let waiting = supabaseAdmin.from('cases').select('id').eq('status', 'OPEN').is('escalated_at', null).lt('created_at', autoCloseCutoffs(new Date()).escalateBefore)
  if (caseIds) waiting = waiting.in('id', [...caseIds])
  const { data, error } = await waiting.limit(BATCH_MAX)
  if (error) throw error
  const ids = (data ?? []).map((c) => c.id as string)
  const offered = await caseIdsWithOffers(ids)
  const targets = ids.filter((id) => !offered.has(id))
  const marked: Marked[] = []
  if (targets.length > 0) {
    const { data: rows, error: markError } = await supabaseAdmin
      .from('cases')
      .update({ escalated_at: new Date().toISOString() })
      .in('id', targets)
      .eq('status', 'OPEN')
      .is('escalated_at', null)
      .select('id, display_id')
    if (markError) throw markError
    marked.push(...((rows ?? []) as Marked[]))
  }
  marked.push(...(await markAgain(caseIds)))
  const cases = marked.map((c) => ({ caseId: c.id, displayId: c.display_id }))
  if (cases.length > 0) await notifyOps({ kind: 'UNMATCHED', cases })
  return cases.length
}

// 印を付けたあとに申し出が来て、いまは選べる申し出がない相談に、印を付け直す
async function markAgain(caseIds?: readonly string[]): Promise<Marked[]> {
  const rows = await allRows<{ id: string; escalated_at: string }>((from, to) => {
    let q = supabaseAdmin.from('cases').select('id, escalated_at').eq('status', 'OPEN').not('escalated_at', 'is', null)
    if (caseIds) q = q.in('id', [...caseIds])
    return q.order('id', { ascending: true }).range(from, to)
  })
  const offers = await byIds<{ case_id: string; created_at: string; updated_at: string | null }>(rows.map((r) => r.id), (ids) => supabaseAdmin.from('offers').select('case_id, created_at, updated_at').in('case_id', ids))
  const lastOffer = new Map<string, number>()
  for (const o of offers) lastOffer.set(o.case_id, Math.max(lastOffer.get(o.case_id) ?? 0, new Date(o.updated_at ?? o.created_at).getTime()))
  const moved = rows.filter((r) => (lastOffer.get(r.id) ?? 0) > new Date(r.escalated_at).getTime())
  if (moved.length === 0) return []
  const offered = await caseIdsWithOffers(moved.map((r) => r.id))
  const marked: Marked[] = []
  for (const r of moved.filter((x) => !offered.has(x.id)).slice(0, BATCH_MAX)) {
    const { data, error } = await supabaseAdmin.from('cases').update({ escalated_at: new Date().toISOString() }).eq('id', r.id).eq('status', 'OPEN').eq('escalated_at', r.escalated_at).select('id, display_id').maybeSingle()
    if (error) throw error
    if (data) marked.push(data as Marked)
  }
  return marked
}

// 応答のあと(after)で呼ぶ形。失敗しても、毎日の処理が拾う
export async function escalateSoon(caseIds: readonly string[]): Promise<void> {
  await escalateUnmatchedCases(caseIds).catch((e: unknown) => console.error('[unmatchedCases]', e))
}
