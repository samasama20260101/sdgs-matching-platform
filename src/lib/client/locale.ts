'use client'

// 画面の言語をブラウザに覚えておく(言語の切り替えと、ログインした人の言語に合わせるところで使う)
import type { AppLocale } from '@/i18n/routing'

// このタブで本人の言語に一度合わせたか(または自分で選んだか)。合わせ直しは1回だけにする
export const LOCALE_RESTORED_KEY = 'samasama.localeRestored'

// 言語だけを替えて同じ画面に移るときの行き先。usePathname はクエリを含まないので、location から足す
// (落とすと、ログインのあとの戻り先・会社か地域か・相談所のコードが消える)
export function samePagePath(pathname: string): string {
  return `${pathname}${window.location.search}`
}

// 本人の言語に合わせ直してよい画面か。ログインの往復の途中(/auth/…)は作り直さない(1 回しか使えないコードを二重に送るため)。
// 合わせるのは、その次に着く画面
export function canRestoreLocale(pathname: string): boolean {
  return !pathname.startsWith('/auth/')
}

// 自分で言語を選んだとき。次に開いたときもこの言語で始め(proxy の next-intl が NEXT_LOCALE を読む)、本人の言語に合わせ直さない
export function rememberChosenLocale(locale: AppLocale) {
  try {
    window.sessionStorage.setItem(LOCALE_RESTORED_KEY, '1')
  } catch {
    // 保存できなくても切り替えはできる
  }
  document.cookie = `NEXT_LOCALE=${locale}; path=/; samesite=lax`
}
