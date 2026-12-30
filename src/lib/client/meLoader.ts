// ログイン状態と「マイページ」(/api/me)の読み込みの順番。SessionProvider が使う(画面と通信は渡してもらい、ここは決まりだけを持つ)。
//   - 読めなかったこと(500・通信の失敗)を「ログインしていない」にしない。unavailable にして、読み直してもらう
//   - 読めなかった人は「読んだ人」に数えない。ログインし直したとき・タブに戻ったときに、もう一度読む
//   - もう読めている人の読み直しが失敗しても、いまの画面を閉じない(書いている途中のことがある)
import type { MeResponse } from '@/lib/client/meTypes'

export type ReadyMe = Extract<MeResponse, { onboarded: true }>

export type SessionState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'suspended' }
  // ログインはしているが、サーバーか通信の都合で読めていない
  | { status: 'unavailable' }
  | { status: 'needsOnboarding'; email: string | null }
  | { status: 'ready'; me: ReadyMe }

type SessionLike = { user: { id: string } }

type Deps<S extends SessionLike> = {
  // 端末に保存してあるセッション。unreadable は、期限の切れたセッションを通信の都合で更新できなかったとき
  readSession: () => Promise<{ session: S | null; unreadable: boolean }>
  fetchMe: () => Promise<MeResponse>
  // サーバーがログインを認めなかったとき、この端末のセッションを消す
  endSession: () => Promise<void>
  onState: (state: SessionState) => void
}

export type MeFailure = 'suspended' | 'signedOut' | 'unavailable'

export function meFailureOf(error: unknown): MeFailure {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown }
  if (code === 'SUSPENDED') return 'suspended'
  return status === 401 ? 'signedOut' : 'unavailable'
}

export function createMeLoader<S extends SessionLike>({ readSession, fetchMe, endSession, onState }: Deps<S>) {
  let state: SessionState = { status: 'loading' }
  let latest = 0
  // 最後に読んだ人。タブに戻るたびに Supabase が SIGNED_IN を出し直すので、同じ人なら読み直さない(undefined は、まだ読めていない)
  let loadedUser: string | null | undefined
  let readyUser: string | null = null

  const show = (next: SessionState) => {
    state = next
    onState(next)
  }

  const fail = (userId: string | null) => {
    loadedUser = undefined
    if (state.status === 'ready' && (userId === null || userId === readyUser)) return
    show({ status: 'unavailable' })
  }

  const load = async (session: S | null): Promise<void> => {
    const ticket = ++latest
    const userId = session?.user.id ?? null
    loadedUser = userId
    if (userId === null) {
      readyUser = null
      show({ status: 'anonymous' })
      return
    }
    // ログインした直後は、読み終わるまでログインの画面を出さない
    if (state.status === 'anonymous') show({ status: 'loading' })
    try {
      const me = await fetchMe()
      if (ticket !== latest) return
      if (me.onboarded) {
        readyUser = userId
        show({ status: 'ready', me })
      } else {
        show({ status: 'needsOnboarding', email: me.email })
      }
    } catch (error) {
      if (ticket !== latest) return
      const failure = meFailureOf(error)
      if (failure === 'suspended') {
        show({ status: 'suspended' })
        return
      }
      // 401 でも、セッションを更新できずにトークンなしで聞いただけなら、ログインが切れたとは言えない
      if (failure === 'signedOut' && !(await readSession()).unreadable) {
        if (ticket !== latest) return
        await endSession()
        if (ticket === latest) await load(null)
        return
      }
      if (ticket !== latest) return
      console.error('[session] me:', error)
      fail(userId)
    }
  }

  return {
    load,
    // 保存してあるセッションから読み直す
    refresh: async (): Promise<void> => {
      const { session, unreadable } = await readSession()
      if (!session && unreadable) fail(null)
      else await load(session)
    },
    // Supabase が知らせるログイン状態の変化
    onAuthEvent: (event: string, session: S | null): void => {
      const userId = session?.user.id ?? null
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && userId === loadedUser) return
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED') {
        void load(session)
      }
    },
  }
}
