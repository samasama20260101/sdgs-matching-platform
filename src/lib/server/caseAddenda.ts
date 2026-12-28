import 'server-only'

// 届けた相談への書き足し(#193)と、解決のあとの経過(v2_49)を読む。同じ表に入っているので、ここで種類を分ける。決まりは src/lib/domain/caseAddenda.ts、書き足すのは /api/cases/[id]/addenda。
// 書き足しは相談の本文と同じく、相談を見られる人(相談者・選ばれた支え手・相談をさがす支え手・運営)にだけ、サーバーから渡す
// (DB の case_addenda は RLS を有効にして規則を置かない。cases と同じ)
import { supabaseAdmin } from '@/lib/supabase/server'
import { raiseWithOutcome, type SubjectType } from '@/lib/domain/intake'
import { normalizeReasons } from '@/lib/domain/sensitivity'
import type { OpsEvent } from './opsNotifyFormat'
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

// 経過に命・暴力にかかわる言葉があれば、相談を緊急・機微に上げ、運営への知らせ(番号と判定だけ。文は載せない)を返す。なければ null。
// 経過を保存する前に呼ぶ(機微になる前の相談として、2段階認証がまだの支え手に見えないように)。上げられなければ例外にし、呼ぶ側は保存しない。
// 前から緊急・機微の相談でも知らせる: 解決した相談は、ほかにだれも見ていないことがあるため
export async function raiseCaseForOutcome(caseId: string, body: string): Promise<OpsEvent | null> {
  // 読んだときのままのときだけ書く。ほかの操作(同じ送信の押し直し・運営の直し)と重なったら、読み直してもう一度
  for (let tries = 0; tries < 3; tries++) {
    const { data: c, error } = await supabaseAdmin.from('cases').select('display_id, subject_type, urgency, is_sensitive, sensitive_reasons').eq('id', caseId).single()
    if (error) throw error
    const reasons = normalizeReasons(c.sensitive_reasons)
    const next = raiseWithOutcome({ subject: c.subject_type as SubjectType, urgency: c.urgency, isSensitive: c.is_sensitive, reasons, body })
    if (!next) return null
    const event: OpsEvent = { kind: 'OUTCOME_WORDS', caseId, displayId: c.display_id, ...next.raised }
    if (!next.raised.urgent && !next.raised.sensitive && next.sensitiveReasons.length === reasons.length) return event
    const update = supabaseAdmin
      .from('cases')
      .update({ urgency: next.urgency, is_sensitive: next.isSensitive, sensitive_reasons: next.sensitiveReasons })
      .eq('id', caseId)
      .eq('is_sensitive', c.is_sensitive)
    const { data: updated, error: updateError } = await (c.urgency === null ? update.is('urgency', null) : update.eq('urgency', c.urgency)).select('id').maybeSingle()
    if (updateError) throw updateError
    if (updated) return event
  }
  throw new Error('ほかの操作と重なりました')
}

// 経過が書かれている相談の id(中身は読まない)
export async function casesWithOutcome(caseIds: readonly string[]): Promise<Set<string>> {
  const rows = await byIds<{ case_id: string }>(caseIds, (ids) => supabaseAdmin.from('case_addenda').select('case_id').eq('kind', 'OUTCOME').in('case_id', ids))
  return new Set(rows.map((r) => r.case_id))
}
