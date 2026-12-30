import 'server-only'

// 認証アプリ(TOTP)の登録を済ませた人を調べる。画面を開いていない人へのメールで、機微・18歳未満の相談を件数に入れてよいかを決めるのに使う。
// 画面と API が見る「このログインで2段階認証を通ったか」(aal)とは別のもので、相談の中身を見せる判定には使わない
import { supabaseAdmin } from '@/lib/supabase/server'
import { mapInBatches } from '@/lib/concurrency'
import { hasAuthenticator } from '@/lib/domain/authenticator'
import { byIds } from './readAll'

const READ_CONCURRENCY = 5

// userIds のうち、登録を済ませた人。Auth を 1 人ずつ読むので、呼ぶ側で宛先を絞ってから渡す。
// 読めなかった人は「登録していない」とみなし(中身を多く伝えない側)、ほかの人の分は続ける。例外は投げない
export async function usersWithAuthenticator(userIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Set()
  let users: { id: string; auth_user_id: string | null }[]
  try {
    users = await byIds(ids, (some) => supabaseAdmin.from('users').select('id, auth_user_id').in('id', some))
  } catch (e) {
    console.error('[mfaEnrollment] users', (e as { message?: string }).message)
    return new Set()
  }
  const found = await mapInBatches(users, READ_CONCURRENCY, async (u): Promise<string | null> => {
    if (!u.auth_user_id) return null
    try {
      const { data, error: authError } = await supabaseAdmin.auth.admin.getUserById(u.auth_user_id)
      if (authError) throw authError
      return hasAuthenticator(data.user?.factors) ? u.id : null
    } catch (e) {
      console.error('[mfaEnrollment] auth', e instanceof Error ? e.message : 'unknown')
      return null
    }
  })
  return new Set(found.filter((id): id is string => id !== null))
}
