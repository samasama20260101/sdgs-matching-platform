'use client'

// 「マイページ」の「この端末への通知」。使えないブラウザでは行を出さない。説明は、使えないときの理由を 1 つだけ出す
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { loadPush, pushSupport, turnOffPush, turnOnPush } from '@/lib/client/webPush'
import { useLoad } from '@/lib/client/useLoad'
import { Toggle } from '@/components/app/ui'

export function PushToggle({ onError }: { onError: (message: string | null) => void }) {
  const t = useTranslations('app.me')
  // ログインしている人の情報を読んでから描くので、サーバーの描画と食い違わない
  const [support, setSupport] = useState(pushSupport)
  const { data, reload } = useLoad(loadPush)
  const [busy, setBusy] = useState(false)

  // 端末の設定で許可を変えて戻ってきたとき(ホーム画面から開いたアプリには、読み込み直すボタンがない)
  useEffect(() => {
    const look = () => setSupport(pushSupport())
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])

  if (support === 'unsupported') return null

  const change = async (on: boolean) => {
    if (!data?.publicKey) return
    setBusy(true)
    onError(null)
    try {
      await (on ? turnOnPush(data.publicKey) : turnOffPush())
    } catch (e) {
      console.warn('[push]', e)
      onError(t('saveFailed'))
    }
    setSupport(pushSupport())
    await reload()
    setBusy(false)
  }

  return (
    <li className="flex flex-col gap-1 py-2">
      <Toggle
        label={t('push')}
        checked={support === 'ready' && Boolean(data?.on)}
        disabled={support !== 'ready' || busy || !data?.publicKey}
        onChange={(on) => void change(on)}
      />
      {/* 押せないスイッチの中に入れると、理由まで薄くなって読みにくい */}
      {support !== 'ready' && <p className="m-0 text-pretty text-note leading-[1.7] text-mist [word-break:auto-phrase]">{support === 'denied' ? t('pushDenied') : t('pushNeedsHomeScreen')}</p>}
    </li>
  )
}
