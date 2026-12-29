// v1(2027-01-04 まで本番)にあって v2 にない画面の URL から、いちばん近い v2 の画面へ。送るのは src/proxy.ts で、戻せるように一時的な転送(307)にする。
// 言語の接頭辞は保つ。クエリは渡さない(v1 の印は v2 では意味がなく、/verify-email にはメールアドレスが入る)。
// 相談の id は v1 と v2 で同じ。だれが見てよいかは、送った先の画面と API がいつもどおり確かめる
import { defaultLocale, isAppLocale, stripLocalePrefix } from '@/i18n/routing'

export const MOVED_PAGES: Readonly<Record<string, string>> = {
  // ログインと登録 → 入口(ログインしている人は、入口からその人のホームへ進む)
  '/login': '/',
  '/signup': '/',
  '/verify-email': '/',
  '/forgot-password': '/',
  '/reset-password': '/',
  // 相談する側
  '/sos/dashboard': '/home',
  '/sos/cases': '/home',
  '/sos/hearing': '/consult/new',
  '/sos/disaster': '/home',
  // 支える側
  '/supporter/dashboard': '/support',
  '/supporter/members': '/support',
  '/supporter/no-organization': '/support',
  // 運営
  '/admin/login': '/admin',
  '/admin/dashboard': '/admin',
  '/admin/regions': '/admin',
  '/admin/mask-lab': '/admin',
  // 自分の設定
  '/profile': '/me',
  '/change-email': '/me',
  '/change-password': '/me',
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
export const MOVED_CASES: readonly { from: RegExp; to: string }[] = [
  { from: new RegExp(`^/sos/result/(${UUID})$`, 'i'), to: '/cases/' },
  { from: new RegExp(`^/supporter/case/(${UUID})$`, 'i'), to: '/support/cases/' },
]

// 送り先のパス(言語の接頭辞つき)。v1 だけの URL でなければ null
export function v1Destination(pathname: string): string | null {
  const path = stripLocalePrefix(pathname)
  const page = Object.hasOwn(MOVED_PAGES, path) ? MOVED_PAGES[path] : null
  const to = page ?? MOVED_CASES.map(({ from, to: base }) => { const id = from.exec(path)?.[1]; return id ? base + id : null }).find((x) => x !== null) ?? null
  if (to === null) return null
  const locale = pathname.split('/')[1]
  if (!isAppLocale(locale) || locale === defaultLocale) return to
  return to === '/' ? `/${locale}` : `/${locale}${to}`
}
