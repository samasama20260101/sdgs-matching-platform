// Supabase Auth にログインのトークンを確かめてもらった答えの読み方(サーバーで使う)。
// Auth がはっきり断ったときだけ「ログインが切れた」とする。Auth の障害・混雑・通信の失敗は、ログインが切れたことにしない
// (401 を返すと、画面はその端末のセッションを消す)

const REFUSED = [400, 401, 403, 404]

export type TokenCheck = 'refused' | 'unavailable'

export function tokenCheckOf(error: { status?: number } | null | undefined): TokenCheck {
  // エラーなしで利用者もいないときは、断られたのと同じ
  if (!error) return 'refused'
  return error.status !== undefined && REFUSED.includes(error.status) ? 'refused' : 'unavailable'
}
