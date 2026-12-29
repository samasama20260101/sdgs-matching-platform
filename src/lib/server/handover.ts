import 'server-only'

// 引き継ぎコードの発行と照合。コードは紙で本人に渡し、DB には sha256 だけを置く
import { createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { formatHandoverCode, HANDOVER_TTL_DAYS } from '@/lib/domain/handover'
import { keyedHash } from './keyedHash'
import { allowedByRateLimit } from './rateLimit'

const newCode = async (submissionKey: string | null) => formatHandoverCode(new Uint8Array(submissionKey ? Buffer.from(await keyedHash('handover-code', submissionKey), 'hex') : randomBytes(32)))
const expiry = () => new Date(Date.now() + HANDOVER_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()

// 代理の登録の引き継ぎコードを出す。コードそのものは DB にないので、押し直されたときに 1 回目と同じコードを返せるよう、
// 送信の値(submissionKey)とサーバーの鍵から作る。送信の値がないとき(前から開いていた画面)は乱数で作る
export async function issueHandoverCode(caseId: string, createdByUserId: string, submissionKey: string | null): Promise<{ code: string; expiresAt: string }> {
  const code = await newCode(submissionKey)
  const hash = hashHandoverCode(code)
  const expiresAt = expiry()
  const { error } = await supabaseAdmin.from('case_handover_codes').insert({ case_id: caseId, code_hash: hash, expires_at: expiresAt, created_by_user_id: createdByUserId })
  if (!error) return { code, expiresAt }
  if (error.code !== '23505') throw error
  // 1 回目が保存したコード
  const { data, error: readError } = await supabaseAdmin.from('case_handover_codes').select('expires_at').eq('case_id', caseId).eq('code_hash', hash).single()
  if (readError) throw readError
  return { code, expiresAt: data.expires_at as string }
}

const REISSUE_LIMIT = { bucket: 'handover-reissue', windowSeconds: 24 * 60 * 60, max: 5 }

// 引き継ぎコードを出し直す。前のコードは、その場で使えなくなる。だれが出し直してよいかは、呼ぶ側が先に確かめる。
// USED = 本人がもう引き継いだ / LIMITED = 1 つの相談に 1 日 5 回まで。押し直された同じ送信には、1 回目と同じコードを返す(回数に数えない)
export async function reissueHandoverCode(caseId: string, userId: string, submissionKey: string | null): Promise<{ code: string; expiresAt: string } | 'USED' | 'LIMITED'> {
  const code = await newCode(submissionKey)
  const hash = hashHandoverCode(code)
  const { data: current, error } = await supabaseAdmin.from('case_handover_codes').select('code_hash, expires_at, used_at').eq('case_id', caseId).maybeSingle()
  if (error) throw error
  if (current?.used_at) return 'USED'
  if (current?.code_hash === hash) return { code, expiresAt: current.expires_at as string }
  if (!(await allowedByRateLimit(REISSUE_LIMIT, caseId))) return 'LIMITED'
  // 登録のときにコードを保存できなかった相談には、行がない
  if (!current) return issueHandoverCode(caseId, userId, submissionKey)
  const expiresAt = expiry()
  const { data: updated, error: updateError } = await supabaseAdmin.from('case_handover_codes')
    .update({ code_hash: hash, expires_at: expiresAt, failed_attempts: 0, created_by_user_id: userId })
    .eq('case_id', caseId).is('used_at', null).select('id').maybeSingle()
  if (updateError) throw updateError
  return updated ? { code, expiresAt } : 'USED'
}

export function hashHandoverCode(normalized: string): string {
  return createHash('sha256').update(`samasama-handover:${normalized}`).digest('hex')
}
