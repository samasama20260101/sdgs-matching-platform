import 'server-only'

// 引き継ぎコードの発行と照合。コードは紙で本人に渡し、DB には sha256 だけを置く
import { createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { formatHandoverCode, HANDOVER_TTL_DAYS } from '@/lib/domain/handover'
import { keyedHash } from './keyedHash'

// 代理の登録の引き継ぎコードを出す。コードそのものは DB にないので、押し直されたときに 1 回目と同じコードを返せるよう、
// 送信の値(submissionKey)とサーバーの鍵から作る。送信の値がないとき(前から開いていた画面)は乱数で作る
export async function issueHandoverCode(caseId: string, createdByUserId: string, submissionKey: string | null): Promise<{ code: string; expiresAt: string }> {
  const code = formatHandoverCode(new Uint8Array(submissionKey ? Buffer.from(await keyedHash('handover-code', submissionKey), 'hex') : randomBytes(32)))
  const hash = hashHandoverCode(code)
  const expiresAt = new Date(Date.now() + HANDOVER_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { error } = await supabaseAdmin.from('case_handover_codes').insert({ case_id: caseId, code_hash: hash, expires_at: expiresAt, created_by_user_id: createdByUserId })
  if (!error) return { code, expiresAt }
  if (error.code !== '23505') throw error
  // 1 回目が保存したコード
  const { data, error: readError } = await supabaseAdmin.from('case_handover_codes').select('expires_at').eq('case_id', caseId).eq('code_hash', hash).single()
  if (readError) throw readError
  return { code, expiresAt: data.expires_at as string }
}

export function hashHandoverCode(normalized: string): string {
  return createHash('sha256').update(`samasama-handover:${normalized}`).digest('hex')
}
