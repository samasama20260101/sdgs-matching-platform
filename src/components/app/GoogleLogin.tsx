'use client'

// 「Google で続ける」の公式のボタン(Google Identity Services、#183)。
//   - 形・文言・色は Google の決まりなので、自分のボタンに替えたり、上に物を重ねたりしない(押したことを伝える API がなく、自作のボタンからは始められない)。幅は 400px まで
//   - 押すと同じ窓で Google のアカウントを選ぶ画面に移る。アカウントは毎回選ぶ(自動で選ぶ FedCM は使わない。保護者が管理する Google アカウントも FedCM では入れない)
//   - 部品が出せないときは今までの方式のボタンを出す。押したのに進まない・戻ってきたときは、今までの方式とメールを案内する
import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { GOOGLE_CLIENT_ID, googleTried, loadGoogleId, saveGooglePending, setGoogleTried } from '@/lib/client/googleLogin'
import { GOOGLE_RECEIVER_PATH, googleButtonWidth, hashNonce, newNonce } from '@/lib/domain/googleLogin'
import { Button } from './ui'

// 押してから Google の画面に移るまでの待ち時間。過ぎてもこの画面にいたら、ほかの方法を案内する
const LEAVE_TIMEOUT_MS = 5_000
// ボタンの中身は Google の枠(iframe)で遅れて出る。過ぎても高さがなければ、出せない端末とみなす
const RENDER_TIMEOUT_MS = 4_000

export function GoogleLogin({ next, onRedirect }: { next: string; onRedirect: () => void }) {
  const t = useTranslations('app.start')
  const locale = useLocale()
  const frame = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [trouble, setTrouble] = useState(googleTried)

  useEffect(() => {
    const box = frame.current
    const parent = host.current
    if (!box || !parent) return
    let alive = true
    let observer: ResizeObserver | undefined
    let leaving: number | undefined
    let rendering: number | undefined
    let drawn = 0

    const start = async () => {
      const api = await loadGoogleId(locale)
      const nonce = newNonce()
      const hashed = await hashNonce(nonce)
      if (!alive) return
      if (!saveGooglePending({ nonce, next })) throw new Error('google login: no storage')
      api.initialize({
        client_id: GOOGLE_CLIENT_ID,
        ux_mode: 'redirect',
        login_uri: `${window.location.origin}${GOOGLE_RECEIVER_PATH}`,
        nonce: hashed,
        auto_select: false,
        use_fedcm_for_button: false,
      })
      const draw = () => {
        const width = googleButtonWidth(box.clientWidth)
        if (width === drawn) return
        drawn = width
        parent.replaceChildren()
        api.renderButton(parent, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width,
          locale,
          click_listener: () => {
            setGoogleTried(true)
            window.clearTimeout(leaving)
            leaving = window.setTimeout(() => setTrouble(true), LEAVE_TIMEOUT_MS)
          },
        })
      }
      draw()
      observer = new ResizeObserver(draw)
      observer.observe(box)
      rendering = window.setTimeout(() => { if (parent.offsetHeight === 0) setUnavailable(true) }, RENDER_TIMEOUT_MS)
    }
    start().catch(() => { if (alive) setUnavailable(true) })

    return () => {
      alive = false
      observer?.disconnect()
      window.clearTimeout(leaving)
      window.clearTimeout(rendering)
      parent.replaceChildren()
    }
  }, [locale, next])

  if (unavailable) return <Button variant="outline" onClick={onRedirect}>{t('google')}</Button>
  return (
    <div ref={frame} className="flex flex-col gap-2">
      <div className="flex min-h-[44px] items-center justify-center">
        <div ref={host} />
      </div>
      {trouble && (
        <div role="status" className="flex flex-col items-start rounded-tool bg-kinari px-4 py-3">
          <p className="m-0 text-body leading-[1.7] text-ink">{t('googleTrouble')}</p>
          <Button variant="quiet" className="text-left" onClick={onRedirect}>{t('googleOtherWay')}</Button>
        </div>
      )}
    </div>
  )
}
