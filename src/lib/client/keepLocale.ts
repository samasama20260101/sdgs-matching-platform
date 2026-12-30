'use client'

// 言語を切り替えたあとに「戻る」「進む」で着いた画面も、いまの言語で出す。
// 履歴に残っている URL は切り替える前の言語のもので(日本語は /start、英語は /en/start)、ブラウザの中だけで戻るときはサーバーを通らないため、
// NEXT_LOCALE を見て送り直す proxy が働かず、その画面だけ前の言語になっていた。
// 履歴の項目が違う言語になるのは切り替えたときだけ(ほかの言語へのリンクは画面にない)なので、戻った先の言語には合わせない
import { useEffect } from 'react'
import { useLocale } from 'next-intl'
import { usePathname, useRouter } from '@/i18n/navigation'
import { defaultLocale, isAppLocale, type AppLocale } from '@/i18n/routing'
import { canRestoreLocale, samePagePath } from './locale'

export function localeOfUrl(pathname: string): AppLocale {
  const first = pathname.split('/')[1]
  return isAppLocale(first) ? first : defaultLocale
}

// 言語が替わると画面の部品は作り直されるので、開いているあいだの値は部品の外に持つ
export function createLocaleKeeper() {
  let shown: AppLocale | null = null
  let back: AppLocale | null = null
  return {
    // 「戻る」「進む」が起きた。着く先の URL の言語が、いま見ている言語と違えば、見ている言語を覚える
    moved(pathname: string) {
      back = shown && localeOfUrl(pathname) !== shown ? shown : null
    },
    // その言語の画面が出た。戻す言語があれば返す
    arrived(locale: AppLocale): AppLocale | null {
      const keep = back !== null && back !== locale ? back : null
      back = null
      if (!keep) shown = locale
      return keep
    },
  }
}

const keeper = createLocaleKeeper()

// 画面を開いているあいだ、ずっと聞く。Next の router は「戻る」を受けた直後に画面を描き直すので、部品の中で聞くと、部品が作り直されて聞きそびれる。
// 描き直しより先に知るために、capture で聞く
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => keeper.moved(window.location.pathname), { capture: true })
}

export function useKeepLocale() {
  const locale = useLocale()
  const pathname = usePathname()
  const router = useRouter()
  useEffect(() => {
    if (!isAppLocale(locale) || !canRestoreLocale(pathname)) return
    const keep = keeper.arrived(locale)
    if (keep) router.replace(samePagePath(pathname), { locale: keep, scroll: false })
  }, [locale, pathname, router])
}
