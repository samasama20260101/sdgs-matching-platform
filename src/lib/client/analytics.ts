'use client'

// Google アナリティクスの読み込みと停止。送ってよいアドレスと画面の決まりは src/lib/domain/analytics.ts だけ。
//   - 一度読み込むと、画面を移っても gtag はページに残り、アドレスの変化を自分で拾って送る。読み込む画面を絞るだけでは
//     足りないので、gtag が送る直前に見る ga-disable の値を、いまのアドレスから毎回決める(getter)
//   - 送らない画面から戻ると、gtag は「前に見ていたページ」としてそのアドレスを送る(gtag の set や config では消せない)。
//     送らない画面を一度でも開いたら、ページを読み込み直すまで送らない
import { analyticsReferrer, ANALYTICS_ID, isAnalyticsHost, isAnalyticsPath } from '@/lib/domain/analytics'

let started = false
let stopped = false

export function stopAnalytics() {
  stopped = true
}

export function startAnalytics() {
  if (started || stopped || !isAnalyticsHost(window.location.hostname)) return
  started = true
  Object.defineProperty(window, `ga-disable-${ANALYTICS_ID}`, { get: () => stopped || !isAnalyticsPath(window.location.pathname) })
  const queue = ((window as unknown as { dataLayer?: unknown[] }).dataLayer ??= [])
  // gtag は配列でなく arguments を受け取る決まり
  const gtag: (...args: unknown[]) => void = function () {
    // eslint-disable-next-line prefer-rest-params
    queue.push(arguments)
  }
  gtag('js', new Date())
  gtag('config', ANALYTICS_ID, { page_referrer: analyticsReferrer(document.referrer, window.location.origin) })
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${ANALYTICS_ID}`
  document.head.appendChild(script)
}
