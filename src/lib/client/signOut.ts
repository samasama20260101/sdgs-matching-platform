// ログアウト。通信ができなくても、この端末のセッションは必ず消す。
//   - いつもは、本人が押したら全部の端末でログアウトする(Supabase の既定)。通信が失敗すると端末のセッションも残るので、
//     そのときは端末の分だけを消す(scope: local は、通信の前に端末から消す)
import { DRAFT_STORAGE_KEY } from '@/lib/domain/consultDraft'
import { PENDING_CODE_KEY } from '@/lib/domain/pendingCode'
import { LOCALE_RESTORED_KEY } from '@/lib/client/locale'

type SignOut = (options?: { scope: 'local' }) => Promise<{ error: unknown }>

export async function signOutEverywhere(signOut: SignOut): Promise<void> {
  try {
    const { error } = await signOut()
    if (!error) return
  } catch {
    // 下で端末の分を消す
  }
  await signOutHere(signOut)
}

// この端末だけ。サーバーに認められなかったセッションを片付けるときに使い、ほかの端末には触らない
export async function signOutHere(signOut: SignOut): Promise<void> {
  try {
    const { error } = await signOut({ scope: 'local' })
    // 端末からは消えている。サーバーの側に残った分は、期限か、次にほかの端末でログアウトしたときに切れる
    if (error) console.warn('[session] sign-out:', error)
  } catch (error) {
    console.warn('[session] sign-out:', error)
  }
}

// このタブに置いた、前の人のものを消す。同じタブを次に使う人に、書きかけの相談を見せない
export function clearTabRecords(keepDraft: boolean) {
  for (const key of keepDraft ? [LOCALE_RESTORED_KEY, PENDING_CODE_KEY] : [LOCALE_RESTORED_KEY, PENDING_CODE_KEY, DRAFT_STORAGE_KEY]) {
    try {
      window.sessionStorage.removeItem(key)
    } catch {
      // 使えない端末では、そもそも置けていない
    }
  }
}
