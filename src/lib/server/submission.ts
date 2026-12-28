import 'server-only'

// 同じ送信を DB に 1 回だけ入れる(決まりは src/lib/domain/submission.ts、列と一意の索引は migrations/v2_35)。
// 相談・代理の登録・書き足し・やりとり・お問い合わせ・手伝いの募集と、そのやりとりで使う。DB に残すのは HMAC だけ(鍵を替えたあとの送り直しは、別の送信になる)
import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { parseSubmissionId, SUBMISSION_HEADER, submissionMaterial, type SubmissionKind } from '@/lib/domain/submission'
import { keyedHash } from './keyedHash'

// 1 回目の結果として返すもの。番号と状態だけで、相談ややりとりの中身は読まない
type Submitted = {
  cases: { id: string; display_id: string; urgency: string | null }
  messages: { id: string }
  inquiries: { display_id: string }
  case_addenda: { id: string }
  recruitments: { id: string }
  recruitment_messages: { id: string }
}
const COLUMNS: Record<keyof Submitted, string> = { cases: 'id, display_id, urgency', messages: 'id', inquiries: 'display_id', case_addenda: 'id', recruitments: 'id', recruitment_messages: 'id' }

export async function submissionKeyOf(request: Request, kind: SubmissionKind, actorId: string | null, content: unknown): Promise<string | null> {
  const submissionId = parseSubmissionId(request.headers.get(SUBMISSION_HEADER))
  return submissionId ? keyedHash('submission', submissionMaterial({ kind, submissionId, actorId, content })) : null
}

// 前に受けた同じ送信。回数の上限や状態を理由に断る前に見る(受け付け済みの送信を断らない)
export async function findSubmitted<T extends keyof Submitted>(table: T, key: string | null): Promise<Submitted[T] | null> {
  if (!key) return null
  const { data, error } = await supabaseAdmin.from(table).select(COLUMNS[table]).eq('submission_key', key).maybeSingle()
  if (error) throw error
  return data as Submitted[T] | null
}

// 行を入れて、その行を返す。同じ送信がほぼ同時に来て先に入っていたら、入れずに先の行を返す。
// followUp は保存できたあとの続き(知らせなど)で、行を入れた 1 回だけ動く。応答は続きを待たない。
// 保存と続きを 1 つの Promise にして、保存を待つ前に after に渡す: 端末との接続が切れて応答の処理が止まっても、続きまで進む
// (保存を待ってから after を呼ぶと、そのあいだに止まったときに、だれにも知らせない相談が残る)
export function insertOnce<T extends keyof Submitted>(table: T, row: Record<string, unknown>, key: string | null, followUp: (row: Submitted[T]) => Promise<unknown>): Promise<Submitted[T]> {
  const stored = insertOrFind(table, row, key)
  after(stored.then(
    async (s) => { if (!s.repeated) await followUp(s.row) },
    // 保存できなかったことは、呼ぶ側が扱う
    () => undefined,
  ).catch((e: unknown) => console.error('[submission] follow-up', table, e)))
  return stored.then((s) => s.row)
}

async function insertOrFind<T extends keyof Submitted>(table: T, row: Record<string, unknown>, key: string | null): Promise<{ row: Submitted[T]; repeated: boolean }> {
  const { data, error } = await supabaseAdmin.from(table).insert({ ...row, submission_key: key }).select(COLUMNS[table]).single()
  if (!error) return { row: data as unknown as Submitted[T], repeated: false }
  const first = error.code === '23505' ? await findSubmitted(table, key) : null
  if (!first) throw error
  return { row: first, repeated: true }
}
