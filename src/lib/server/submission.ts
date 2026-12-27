import 'server-only'

// 同じ送信を DB に 1 回だけ入れる(決まりは src/lib/domain/submission.ts、列と一意の索引は migrations/v2_35)。
// 相談・代理の登録・やりとり・お問い合わせで使う。DB に残すのは HMAC だけ(鍵を替えたあとの送り直しは、別の送信になる)
import { supabaseAdmin } from '@/lib/supabase/server'
import { parseSubmissionId, SUBMISSION_HEADER, submissionMaterial, type SubmissionKind } from '@/lib/domain/submission'
import { keyedHash } from './keyedHash'

// 1 回目の結果として返すもの。番号と状態だけで、相談ややりとりの中身は読まない
type Submitted = {
  cases: { id: string; display_id: string; urgency: string | null }
  messages: { id: string }
  inquiries: { display_id: string }
}
const COLUMNS: Record<keyof Submitted, string> = { cases: 'id, display_id, urgency', messages: 'id', inquiries: 'display_id' }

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

// 行を入れる。同じ送信がほぼ同時に来て先に入っていたら、入れずにその行を返す(repeated)。知らせなどの続きの処理は、repeated でないときだけ行う
export async function insertOnce<T extends keyof Submitted>(table: T, row: Record<string, unknown>, key: string | null): Promise<{ row: Submitted[T]; repeated: boolean }> {
  const { data, error } = await supabaseAdmin.from(table).insert({ ...row, submission_key: key }).select(COLUMNS[table]).single()
  if (!error) return { row: data as unknown as Submitted[T], repeated: false }
  const first = error.code === '23505' ? await findSubmitted(table, key) : null
  if (!first) throw error
  return { row: first, repeated: true }
}
