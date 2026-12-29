'use client'

// 灯りのともる地球の canvas。記録の画面(RecordScreen)と公開ページ(PublicGlobe)で使う。
// 大きさに合わせて置き直すことと、なぞって回すことだけを持つ。何をともすか・選ぶかは、使う側が Globe に渡す
import { useEffect, useRef, type PointerEvent } from 'react'
import { useTranslations } from 'next-intl'
import type { Globe } from '@/lib/client/globe'
import { pauseWhenHidden } from '@/lib/client/ticker'
import type { GlobeLayout } from '@/lib/domain/globe'
import { LineIcon } from '@/components/app/LineIcon'
import { cx } from '@/components/app/ui'

// これより動いたら、押したのでなく、なぞったとみなす
const DRAG = 6

type Props = {
  globe: Globe
  // useCallback で包んで渡す
  layout: (width: number, height: number) => GlobeLayout
  turnable: boolean
  onTap?: (light: number) => void
  // マウスを重ねた灯り。ないときは -1
  onHover?: (light: number) => void
}

export function GlobeCanvas({ globe, layout, turnable, onTap, onHover }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; angle: number; moved: boolean } | null>(null)
  const moved = useRef(false)

  useEffect(() => {
    const canvas = ref.current
    const box = canvas?.parentElement
    if (!canvas || !box) return
    globe.attach(canvas)
    const fit = () => {
      const [w, h] = [box.clientWidth, box.clientHeight]
      if (!globe.resize(w, h)) return
      globe.ticker.finish()
      globe.place(layout(w, h))
      globe.redraw()
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => observer.disconnect()
  }, [globe, layout])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const stop = pauseWhenHidden(canvas, [globe.ticker])
    return () => {
      stop()
      globe.ticker.stop()
    }
  }, [globe])

  const at = (e: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const box = e.currentTarget.getBoundingClientRect()
    return globe.nearest(e.clientX - box.left, e.clientY - box.top)
  }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    moved.current = false
    drag.current = { x: e.clientX, angle: globe.angle, moved: false }
  }
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const from = drag.current
    if (from && turnable) {
      const by = e.clientX - from.x
      if (!from.moved && Math.abs(by) > DRAG) {
        from.moved = moved.current = true
        e.currentTarget.setPointerCapture(e.pointerId)
      }
      if (from.moved) return globe.drag(from.angle, by)
    }
    if (!onHover || e.pointerType !== 'mouse') return
    const light = at(e)
    e.currentTarget.style.cursor = light >= 0 ? 'pointer' : ''
    onHover(light)
  }
  const up = () => { drag.current = null }
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cx('absolute inset-0 h-full w-full touch-pan-y', turnable && 'cursor-grab')}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={(e) => {
        if (!drag.current?.moved) up()
        if (e.pointerType === 'mouse') onHover?.(-1)
      }}
      onClick={(e) => {
        const light = moved.current ? -1 : at(e)
        if (light >= 0) onTap?.(light)
      }}
    />
  )
}

// 地球を左右に回すボタン。13 件からだけ出す(12 件までは、灯りがすべて手前にある)
export function TurnButtons({ globe }: { globe: Globe }) {
  const t = useTranslations('support.contrib.globe')
  const button = 'absolute bottom-2 z-[1] flex h-11 w-11 items-center justify-center text-white desk:bottom-8 desk:rounded-tool desk:border desk:border-night-line desk:bg-night-deep'
  return (
    <>
      <button type="button" aria-label={t('left')} onClick={() => globe.turnBy(1.05)} className={cx(button, 'left-2 desk:left-8')}><LineIcon name="back" size={24} /></button>
      <button type="button" aria-label={t('right')} onClick={() => globe.turnBy(-1.05)} className={cx(button, 'right-2 desk:left-[84px] desk:right-auto')}><LineIcon name="right" size={24} /></button>
    </>
  )
}
