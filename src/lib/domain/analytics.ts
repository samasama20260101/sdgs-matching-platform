// Google アナリティクスに送ってよい画面(#187)。入口と紹介の画面だけで、一覧にない画面からは送らない。
// 送る画面はプライバシーポリシーの外部送信の表に書いてある。ここを変えるときはポリシーも直す。
//   - 相談する人のホーム(/home)は、自分の相談が並ぶので入れない
//   - 支援団体の一覧とページ(/supporters)は、どの分野の団体を見たかから困りごとが推し量れるので入れない
import { stripLocalePrefix } from '@/i18n/routing'

export const ANALYTICS_ID = 'G-8S5GP8P7EZ'

// 送るのは本番のアドレスで開いたときだけ。手元(localhost)・Staging・切り替えの前の確かめのアドレス(workers.dev)で開いた分を、本番の数字に混ぜない
const ANALYTICS_HOST = 'app.samasama.site'

export const isAnalyticsHost = (hostname: string): boolean => hostname === ANALYTICS_HOST

const ANALYTICS_PATHS: readonly string[] = ['/', '/story', '/learn', '/news', '/namia', '/trial', '/contact']

// pathname は言語の接頭辞(/en・/es)が付いたままでよい
export function isAnalyticsPath(pathname: string): boolean {
  const path = stripLocalePrefix(pathname).replace(/(.)\/$/, '$1')
  return ANALYTICS_PATHS.includes(path) || /^\/news\/[^/]+$/.test(path)
}

// 「前に見ていたページ」として送ってよいアドレス。送らない画面のアドレスは、次に開いた画面からも送らない。
// ほかのサイトから来たときはそのまま(どこから来たかを知るため)
export function analyticsReferrer(referrer: string, origin: string): string {
  if (!referrer) return ''
  try {
    const url = new URL(referrer)
    return url.origin !== origin || isAnalyticsPath(url.pathname) ? referrer : ''
  } catch {
    return ''
  }
}
