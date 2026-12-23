'use client'

// ボットよけ(Cloudflare Turnstile、#225)の部品と、印を取る hook。ふつうは何も見えず、怪しいときだけ 1 回押してもらう枠が出る。
// 使い方: const { turnstileRef, getToken } = useTurnstile() → 送るボタンのすぐ上に <Turnstile ref={turnstileRef} action="…" /> → 送る直前に await getToken()
// サイトキーがない環境では何も出さず、getToken は null を返す(印なしで送る)
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { loadTurnstile, runTurnstile, TURNSTILE_SITE_KEY, type TurnstilePhase, type TurnstileRun } from '@/lib/client/turnstile'
import { otherLoginMethods, type TurnstileAction } from '@/lib/domain/turnstile'
import { ButtonLink } from './ButtonLink'
import { Button } from './ui'

export type TurnstileHandle = { getToken: () => Promise<string | null> }

export function useTurnstile() {
  const turnstileRef = useRef<TurnstileHandle>(null)
  const getToken = useCallback(async () => (await turnstileRef.current?.getToken()) ?? null, [])
  return { turnstileRef, getToken }
}

export function Turnstile({ ref, action }: { ref: Ref<TurnstileHandle>; action: TurnstileAction }) {
  const t = useTranslations('app.turnstile')
  const locale = useLocale()
  const container = useRef<HTMLDivElement>(null)
  const run = useRef<TurnstileRun | null>(null)
  const [phase, setPhase] = useState<TurnstilePhase>('quiet')

  // 押してから待たせないように、画面を開いたときにスクリプトだけ読んでおく(読めなければ、送るときに読み直す)
  useEffect(() => {
    if (TURNSTILE_SITE_KEY) loadTurnstile().catch(() => undefined)
    return () => run.current?.cancel()
  }, [])

  useImperativeHandle(ref, () => ({
    getToken: async () => {
      run.current?.cancel()
      if (!TURNSTILE_SITE_KEY || !container.current) return null
      run.current = runTurnstile(container.current, { action, language: locale, onPhase: setPhase })
      return run.current.token
    },
  }), [action, locale])

  if (!TURNSTILE_SITE_KEY) return null
  return (
    <div className={phase === 'quiet' ? undefined : 'flex flex-col gap-2 pb-4'}>
      <p role="status" className="m-0 text-body leading-[1.7] text-ink-soft">{phase === 'interactive' ? t('interactive') : phase === 'slow' ? t('slow') : null}</p>
      <div ref={container} />
    </div>
  )
}

// 確認ができなかったときの知らせ。黙って押せないままにせず、次にできることを書く。
// ほかのログインの方法は、その環境・画面で使えるものだけを渡す
export function TurnstileTrouble({ kind, google = false, line = false, busy, onRetry }: { kind: 'login' | 'contact'; google?: boolean; line?: boolean; busy: boolean; onRetry: () => void }) {
  const t = useTranslations('app.turnstile')
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-tool bg-coral-soft px-4 py-3">
      <p className="m-0 text-body leading-[1.7] text-coral-ink">{t(kind === 'login' ? 'loginFailed' : 'contactFailed', { methods: otherLoginMethods({ google, line }) })}</p>
      <div className="flex flex-wrap gap-x-6">
        <Button variant="quiet" disabled={busy} onClick={onRetry}>{t('retry')}</Button>
        {kind === 'login' && <ButtonLink href="/contact" variant="quiet">{t('toContact')}</ButtonLink>}
      </div>
    </div>
  )
}
