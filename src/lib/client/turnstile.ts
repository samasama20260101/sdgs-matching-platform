'use client'

// ボットよけ(Cloudflare Turnstile、#225)の印を画面で取る。決まりは src/lib/domain/turnstile.ts、出す部品は src/components/app/Turnstile.tsx。
//   - サイトキー(NEXT_PUBLIC_TURNSTILE_SITE_KEY)がなければ何もしない(スクリプトも読まない)
//   - 印は 1 回しか使えず 300 秒で切れるので、送るたびに部品を作り直して取る(取り置きしない)
//   - 取れなかったときは null を返し、呼ぶ側はそのまま送る。断るかはサーバーと Supabase が決める
//     (秘密の鍵を外して止めたときや、Auth の設定を入れる前に、画面だけが人を止めないため)
// https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
import { isRetryableWidgetError, type TurnstileAction } from '@/lib/domain/turnstile'

export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? ''

// 公式の決まりで、このアドレスから直接読む(写しを置かない)
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const SCRIPT_TIMEOUT_MS = 10_000
// 押してもらう確認が出るまでの待ち時間の上限。出たあとは人を待つので、部品の時間切れ(timeout-callback)に任せる
const CHALLENGE_TIMEOUT_MS = 15_000
const SLOW_AFTER_MS = 3_000
const RETRY_INTERVAL_MS = 2_000
const MAX_WIDGET_ERRORS = 2
// 部品の幅は 300px から。狭い画面では縦長の形にする
const FLEXIBLE_MIN_WIDTH = 300

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string | undefined
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

let loading: Promise<TurnstileApi> | null = null

// スクリプトを読む。読めなかったら次に呼んだときに読み直す
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = (reason: string) => {
      window.clearTimeout(timer)
      script.remove()
      loading = null
      reject(new Error(`turnstile script: ${reason}`))
    }
    const timer = window.setTimeout(() => fail('timeout'), SCRIPT_TIMEOUT_MS)
    script.onload = () => {
      if (!window.turnstile) return fail('no api')
      window.clearTimeout(timer)
      resolve(window.turnstile)
    }
    script.onerror = () => fail('blocked')
    script.async = true
    script.src = SCRIPT_URL
    document.head.appendChild(script)
  })
  return loading
}

// quiet: 何も出さない / slow: 時間がかかっている / interactive: 押してもらう確認が出ている
export type TurnstilePhase = 'quiet' | 'slow' | 'interactive'

export type TurnstileRun = { token: Promise<string | null>; cancel: () => void }

export function runTurnstile(container: HTMLElement, options: { action: TurnstileAction; language: string; onPhase: (phase: TurnstilePhase) => void }): TurnstileRun {
  let settle: (token: string | null) => void = () => undefined
  const token = new Promise<string | null>((resolve) => { settle = resolve })
  const host = document.createElement('div')
  let api: TurnstileApi | null = null
  let widgetId: string | undefined
  let done = false
  let errors = 0
  let limit: number | undefined

  const finish = (value: string | null) => {
    if (done) return
    done = true
    window.clearTimeout(limit)
    window.clearTimeout(slow)
    options.onPhase('quiet')
    // 部品の呼び出しの途中で消さない(部品が後始末を終えてから外す)
    window.setTimeout(() => {
      try {
        if (api && widgetId) api.remove(widgetId)
      } catch {
        // 部品がもう無いときは、置き場所を消すだけでよい
      }
      host.remove()
    }, 0)
    settle(value)
  }
  const startLimit = () => {
    window.clearTimeout(limit)
    limit = window.setTimeout(() => finish(null), CHALLENGE_TIMEOUT_MS)
  }
  const slow = window.setTimeout(() => options.onPhase('slow'), SLOW_AFTER_MS)

  loadTurnstile().then((loaded) => {
    if (done) return
    api = loaded
    container.appendChild(host)
    startLimit()
    widgetId = loaded.render(host, {
      sitekey: TURNSTILE_SITE_KEY,
      action: options.action,
      language: options.language,
      theme: 'light',
      size: container.clientWidth >= FLEXIBLE_MIN_WIDTH ? 'flexible' : 'compact',
      appearance: 'interaction-only',
      'response-field': false,
      'feedback-enabled': false,
      'refresh-expired': 'never',
      'refresh-timeout': 'never',
      'retry-interval': RETRY_INTERVAL_MS,
      callback: (value: string) => finish(value),
      'error-callback': (code: unknown) => {
        errors += 1
        // false を返すと、部品が自分でやり直す
        if (isRetryableWidgetError(code) && errors < MAX_WIDGET_ERRORS) return false
        console.warn('[turnstile]', options.action, String(code))
        finish(null)
        return true
      },
      'before-interactive-callback': () => {
        if (done) return
        window.clearTimeout(limit)
        window.clearTimeout(slow)
        options.onPhase('interactive')
      },
      'after-interactive-callback': () => {
        if (done) return
        options.onPhase('quiet')
        startLimit()
      },
      'timeout-callback': () => finish(null),
      'unsupported-callback': () => finish(null),
    })
  }).catch(() => finish(null))

  return { token, cancel: () => finish(null) }
}
