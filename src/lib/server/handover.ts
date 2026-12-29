import 'server-only'

// 引き継ぎコードの発行と照合。コードは紙で本人に渡し、DB には sha256 だけを置く
import { createHash, randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { formatHandoverCode, HANDOVER_MAX_FAILED_ATTEMPTS, HANDOVER_TTL_DAYS } from '@/lib/domain/handover'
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

// 1 つの相談に 1 日 5 回まで。運営の分は別に数える(団体が使い切ったあとでも、本人の問い合わせに応えられるように)
const REISSUE_LIMIT = { ORGANIZATION: { bucket: 'handover-reissue', windowSeconds: 24 * 60 * 60, max: 5 }, TEAM: { bucket: 'handover-reissue-team', windowSeconds: 24 * 60 * 60, max: 5 } }
const REISSUE_TRIES = 5

type CodeRow = { code_hash: string; expires_at: string; used_at: string | null; failed_attempts: number; created_by_user_id: string | null }

// 運営が本人に渡したコードで、まだ使えるもの。団体が出し直すと、本人の手元のコードが使えなくなる
async function heldByConsultee(c: CodeRow): Promise<boolean> {
  if (!c.created_by_user_id || new Date(c.expires_at) < new Date() || c.failed_attempts >= HANDOVER_MAX_FAILED_ATTEMPTS) return false
  const { data, error } = await supabaseAdmin.from('users').select('role').eq('id', c.created_by_user_id).maybeSingle()
  if (error) throw error
  return data?.role === 'ADMIN'
}

// 引き継ぎコードを出し直す。前のコードは、その場で使えなくなる。だれが出し直してよいかは、呼ぶ側が先に確かめる。issuer: 登録した団体(ORGANIZATION)か運営(TEAM)か
// USED = 本人がもう引き継いだ / LIMITED = 1 日の上限 / TEAM_ISSUED = 運営が発行したコードがまだ使えるので、団体は出し直せない。
// 押し直された同じ送信には、1 回目と同じコードを返す(回数に数えない)。同時に出し直されたら、あとから書いたほうのコードが使える
export async function reissueHandoverCode(caseId: string, userId: string, submissionKey: string | null, issuer: keyof typeof REISSUE_LIMIT): Promise<{ code: string; expiresAt: string } | 'USED' | 'LIMITED' | 'TEAM_ISSUED'> {
  const code = await newCode(submissionKey)
  const hash = hashHandoverCode(code)
  let counted = false
  for (let n = 0; n < REISSUE_TRIES; n += 1) {
    const { data, error } = await supabaseAdmin.from('case_handover_codes').select('code_hash, expires_at, used_at, failed_attempts, created_by_user_id').eq('case_id', caseId).maybeSingle()
    if (error) throw error
    const current = data as CodeRow | null
    if (current?.used_at) return 'USED'
    if (current?.code_hash === hash) return { code, expiresAt: current.expires_at }
    if (current && issuer === 'ORGANIZATION' && (await heldByConsultee(current))) return 'TEAM_ISSUED'
    if (!counted && !(await allowedByRateLimit(REISSUE_LIMIT[issuer], caseId))) return 'LIMITED'
    counted = true
    const next = { code_hash: hash, expires_at: expiry(), created_by_user_id: userId }
    if (!current) {
      // 登録のときにコードを保存できなかった相談には、行がない。同時に作られていたら(23505)、その行を読み直して決める
      const { error: insertError } = await supabaseAdmin.from('case_handover_codes').insert({ case_id: caseId, ...next })
      if (!insertError) return { code, expiresAt: next.expires_at }
      if (insertError.code !== '23505') throw insertError
      continue
    }
    // 読んだときのコードのままなら書き換える。変わっていたら、読み直して決める
    const { data: updated, error: updateError } = await supabaseAdmin.from('case_handover_codes')
      .update({ ...next, failed_attempts: 0 }).eq('case_id', caseId).eq('code_hash', current.code_hash).is('used_at', null).select('id').maybeSingle()
    if (updateError) throw updateError
    if (updated) return { code, expiresAt: next.expires_at }
  }
  throw new Error('handover code is changing')
}

export function hashHandoverCode(normalized: string): string {
  return createHash('sha256').update(`samasama-handover:${normalized}`).digest('hex')
}
