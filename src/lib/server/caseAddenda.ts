import 'server-only'

// 届けた相談への書き足し(#193)と、解決のあとの経過(v2_49)を読む。同じ表に入っているので、ここで種類を分ける。決まりは src/lib/domain/caseAddenda.ts、書き足すのは /api/cases/[id]/addenda。
// 書き足しは相談の本文と同じく、相談を見られる人(相談者・選ばれた支え手・相談をさがす支え手・運営)にだけ、サーバーから渡す
// (DB の case_addenda は RLS を有効にして規則を置かない。cases と同じ)
import { supabaseAdmin } from '@/lib/supabase/server'
import { byIds } from './readAll'

export type CaseAddendum = { id: string; body: string; createdAt: string }

// 書き足しだけ(古い順)。分類・提案・書き足しの回数に使うので、経過は入れない
export async function loadAddenda(caseId: string): Promise<CaseAddendum[]> {
  const { data, error } = await supabaseAdmin.from('case_addenda').select('id, body, created_at').eq('case_id', caseId).eq('kind', 'ADDENDUM').order('seq', { ascending: true })
  if (error) throw error
  return (data ?? []).map((r) => ({ id: r.id as string, body: r.body as string, createdAt: r.created_at as string }))
}

// 講じた対策とその後の経過(1 つの相談に 1 件)。渡してよいのは、相談者・選ばれた支え手・運営だけ
export async function loadOutcome(caseId: string): Promise<CaseAddendum | null> {
  const { data, error } = await supabaseAdmin.from('case_addenda').select('id, body, created_at').eq('case_id', caseId).eq('kind', 'OUTCOME').maybeSingle()
  if (error) throw error
  return data ? { id: data.id as string, body: data.body as string, createdAt: data.created_at as string } : null
}

// 経過が書かれている相談の id(中身は読まない)
export async function casesWithOutcome(caseIds: readonly string[]): Promise<Set<string>> {
  const rows = await byIds<{ case_id: string }>(caseIds, (ids) => supabaseAdmin.from('case_addenda').select('case_id').eq('kind', 'OUTCOME').in('case_id', ids))
  return new Set(rows.map((r) => r.case_id))
}
