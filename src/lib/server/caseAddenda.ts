import 'server-only'

// 届けた相談への書き足し(#193)を読む。決まりは src/lib/domain/caseAddenda.ts、書き足すのは /api/cases/[id]/addenda。
// 書き足しは相談の本文と同じく、相談を見られる人(相談者・選ばれた支え手・相談をさがす支え手・運営)にだけ、サーバーから渡す
// (DB の case_addenda は RLS を有効にして規則を置かない。cases と同じ)
import { supabaseAdmin } from '@/lib/supabase/server'

export type CaseAddendum = { id: string; body: string; createdAt: string }

// 古い順
export async function loadAddenda(caseId: string): Promise<CaseAddendum[]> {
  const { data, error } = await supabaseAdmin.from('case_addenda').select('id, body, created_at').eq('case_id', caseId).order('seq', { ascending: true })
  if (error) throw error
  return (data ?? []).map((r) => ({ id: r.id as string, body: r.body as string, createdAt: r.created_at as string }))
}
