// ログインのあとに戻る先(純粋関数)。同じサイトの中のパスだけを通す
import { sameOriginPath } from './sameOrigin'

// ログインの画面へ送るときのパス。今いる画面のクエリ(会社か地域か・相談所の QR など)も戻り先に含める
export function loginPathFor(pathname: string, search = ''): string {
  return `/start?next=${encodeURIComponent(`${pathname}${search}`)}`
}

export function safeNext(value: string | null | undefined, fallback = '/home'): string {
  const path = sameOriginPath(value)
  return path === null || path.startsWith('/start') ? fallback : path
}
