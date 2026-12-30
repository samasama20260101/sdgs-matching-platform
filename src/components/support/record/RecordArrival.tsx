'use client'

// 「わたしの社会貢献」を開いたとき、まだ見せていない解決と「ありがとう」を見せる層。記録の画面の上に重ね、終わると外れて、下の記録がそのまま残る。
// 見せる物があるときだけ読み込む(RecordScreen)。押せば先へ進み、手紙を読んでいるあいだは、ボタンを押すまで待つ。
// 見出しは RecordScreen が読み上げるので、ここでは読ませない
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useTranslations } from 'next-intl'
import type { Globe } from '@/lib/client/globe'
import { pauseWhenHidden, prefersReducedMotion, Ticker } from '@/lib/client/ticker'
import { useDesk } from '@/lib/client/useDesk'
import { SCENE_MS, swapMs, type Arrival, type Scene } from '@/lib/domain/arrival'
import { Drop } from '@/components/app/Mark'
import { Phrases } from '@/components/app/Phrases'
import { Button, cx } from '@/components/app/ui'
import { ArrivalMotion, seaShape, type RecordParts, type SeaShape } from './arrivalMotion'
import { ThanksFace } from './RecordLetter'

export const STAGE = 'fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] top-14 z-10 overflow-hidden text-white desk:bottom-0 desk:top-16'

// 上の縁が波の面。up: 山から始める
function wavePath(width: number, y: number, bottom: number, halves: number, up: boolean): string {
  const step = width / halves
  return `M0 ${y}${Array.from({ length: halves }, (_, i) => `q${step / 2} ${(i % 2 === 0) === up ? -14 : 14} ${step} 0`).join('')}V${bottom}H0Z`
}

const RINGS = { narrow: [[56, 9, 2.5], [112, 18, 2], [172, 27, 1.5]], wide: [[130, 14, 3], [290, 32, 2.5], [520, 57, 2], [820, 90, 1.5]] }

function Sea({ width, center, shape }: { width: number; center: number; shape: SeaShape }) {
  const { surface, sink, halves, wide } = shape
  const height = surface + sink + 1000
  const layers = wide ? [90, 200, 340, 500] : [70, 150, 260, 380]
  const [ringY, namia] = wide ? [surface + 30, { left: width * 0.4, top: surface - 151, width: 130 }] : [surface + 22, { left: 28, top: surface - 84, width: 76 }]
  return (
    <div data-part="world" aria-hidden="true" className="absolute inset-x-0 top-0 will-change-transform" style={{ height }}>
      <svg width={width} height={height} className="absolute left-0 top-0 block">
        <rect width={width} height={height} className="fill-night-deep" />
        <rect width={width} height={surface + layers[0]} className="fill-lamp-faint" />
        <rect y={surface} width={width} height={layers[0] + 20} className="fill-lamp" />
        {(wide ? RINGS.wide : RINGS.narrow).map(([rx, ry, stroke]) => (
          <ellipse key={rx} data-ring="" cx={center} cy={ringY} rx={rx} ry={ry} fill="none" stroke="#fff" strokeWidth={stroke} style={{ transformOrigin: `${center}px ${ringY}px`, opacity: 0 }} />
        ))}
        {['fill-dawn', 'fill-night-soft', 'fill-night', 'fill-night-deep'].map((fill, i) => <path key={fill} d={wavePath(width, surface + layers[i], height, halves, i % 2 === 0)} className={fill} />)}
      </svg>
      {/* eslint-disable-next-line @next/next/no-img-element -- 動きの中で位置と濃さを変える飾りの絵 */}
      <img data-part="namia" src="/namia.webp" alt="" className="absolute" style={{ ...namia, height: (namia.width * 1223) / 910 }} />
    </div>
  )
}

const FLAP = { stroke: 'var(--color-night)', strokeWidth: 1.5, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' } as const
function Paper({ part, d, fill, className }: { part: 'open' | 'back' | 'cover' | 'shut'; d: string; fill: string; className: string }) {
  return <svg data-part={part} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className={cx('invisible absolute left-0 w-full overflow-visible', className)}><path d={d} className={fill} {...FLAP} /></svg>
}

type Props = {
  arrival: Arrival
  globe: Globe
  record: { canvas: RefObject<HTMLElement | null>; top: RefObject<HTMLElement | null>; growth: RefObject<HTMLElement | null>; list: RefObject<HTMLElement | null> }
  // 最後の手紙が出たとき・「記録を見る」を押したとき・終わったとき。何度呼んでもよい
  onSeen: () => void
  // 灯りがともったとき(件数を増やす)
  onLand: () => void
  // moveFocus: 記録の題へ焦点を移す
  onEnd: (moveFocus: boolean) => void
}

export function RecordArrival({ arrival, globe, record, onSeen, onLand, onEnd }: Props) {
  const t = useTranslations('support.contrib.arrival')
  const desk = useDesk()
  const letters = arrival.letters
  const [index, setIndex] = useState(0)
  // 幅は、縦のスクロールバーも入れた幅。動いているあいだは下の画面を送らせず、スクロールバーが消えて、その分も海になる
  const [size] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const [ticker] = useState(() => new Ticker())
  const stage = useRef<HTMLDivElement>(null)
  const word = useRef<HTMLHeadingElement & HTMLParagraphElement>(null)
  const motion = useRef<ArrivalMotion | null>(null)
  const scene = useRef<Scene | 'read'>('read')
  const pressed = useRef(false)
  // パソコンの幅では、しずくと封筒を右に置く。封筒は 520px
  const envelopeLeft = Math.round(size.w * 0.5 + (size.w < 1400 ? 20 : 60))
  const shape = seaShape(desk, size.h - 64)

  const play = useCallback((next: Scene, frame: (t: number) => void, end: () => void) => {
    scene.current = next
    const ms = SCENE_MS[next]
    const done = () => {
      scene.current = 'read'
      end()
    }
    if (!prefersReducedMotion()) return ticker.play(ms, frame, done)
    frame(ms)
    done()
  }, [ticker])
  const end = useCallback(() => {
    motion.current?.clear()
    onSeen()
    onEnd(pressed.current || stage.current?.contains(document.activeElement) === true)
  }, [onSeen, onEnd])

  // 始めるのは 1 度だけ。画面の幅が変わったら、いまの場面を終わりまで進めてから測り直す
  const start = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    start.current = () => {
      const parts = { canvas: record.canvas.current, top: record.top.current, growth: record.growth.current, list: record.list.current }
      if (!stage.current || !parts.canvas || !parts.top || !parts.list) return end()
      const m = new ArrivalMotion(stage.current, parts as RecordParts, globe, arrival, shape, onLand)
      motion.current = m
      m.measure()
      if (letters.length === 0) play('bare', (ms) => m.bare(ms), end)
      else play('fall', (ms) => m.fall(ms, true), () => { if (letters.length === 1) onSeen() })
    }
  })
  useEffect(() => {
    const element = stage.current
    if (!element) return
    start.current()
    const stop = pauseWhenHidden(element, [ticker])
    const refit = () => {
      ticker.finish()
      if (scene.current === 'read') motion.current?.measure()
    }
    window.addEventListener('resize', refit)
    // 下の記録の画面を、動いているあいだに送らせない
    const root = document.documentElement
    root.style.overflow = 'hidden'
    window.scrollTo(0, 0)
    return () => {
      stop()
      ticker.stop()
      window.removeEventListener('resize', refit)
      root.style.overflow = ''
    }
  }, [ticker])

  const fly = () => {
    const m = motion.current
    if (!m) return
    onSeen()
    m.measure()
    if (arrival.target < 0) play('leave', (ms) => m.leave(ms), end)
    else play('fly', (ms) => m.fly(ms), end)
  }
  const swap = () => {
    const m = motion.current
    if (!m) return
    const next = index + 1
    let replaced = false
    const replace = () => {
      if (replaced) return
      replaced = true
      // 替わった手紙の高さで測り直すので、ここで画面に入れる
      flushSync(() => setIndex(next))
      stage.current?.querySelector('[data-part="front"]')?.scrollTo(0, 0)
      m.measure()
    }
    const done = () => {
      word.current?.focus({ preventScroll: true })
      if (next === letters.length - 1) onSeen()
    }
    m.measure()
    if (swapMs(next) === 0) {
      replace()
      return done()
    }
    play('swap', (ms) => {
      if (ms >= SCENE_MS.swap / 2) replace()
      m.swap(ms)
    }, done)
  }
  const press = (e: MouseEvent) => {
    e.stopPropagation()
    pressed.current = true
    const moving = scene.current
    ticker.finish()
    if (moving === 'fly' || moving === 'bare' || moving === 'leave') return
    if (index >= letters.length - 1) return fly()
    // まだ出ていない手紙は、飛ばさずに見せる
    if (moving === 'read') swap()
  }

  const more = index < letters.length - 1
  const light = letters[index]
  const head = <Phrases text={t(arrival.fresh.length > 0 ? 'resolved' : 'late')} />
  return (
    <div ref={stage} className={cx(STAGE, 'bg-night-deep')} onClick={() => ticker.finish()}>
      <Sea width={size.w} center={desk ? envelopeLeft + 260 : size.w / 2} shape={shape} />
      <div data-part="drop" aria-hidden="true" className="pointer-events-none absolute left-0 top-0 z-[2] will-change-transform" style={{ transformOrigin: `${shape.drop * 0.3655}px ${shape.drop * 0.67}px` }}><Drop height={shape.drop} lit={letters.length > 0} /></div>
      <div data-part="light" aria-hidden="true" className={cx('pointer-events-none absolute z-[5] will-change-[transform,clip-path]', letters.length > 0 ? 'bg-tomoshibi' : 'bg-leaf-soft')} />
      <div data-part="front" className="absolute inset-0 z-[3] overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-color:var(--color-on-night)_transparent]">
        <div className="mx-auto flex min-h-full max-w-[504px] flex-col px-6 pb-6 pt-4 desk:mx-0 desk:max-w-none desk:py-10 desk:pl-[var(--envelope-left)] desk:pr-[var(--envelope-right)]" style={{ '--envelope-left': `${envelopeLeft}px`, '--envelope-right': `${size.w - envelopeLeft - 520}px` } as React.CSSProperties}>
          <div data-part="head" aria-hidden="true" className="relative z-[5] text-title font-bold leading-[1.45] text-balance desk:absolute desk:left-24 desk:top-[10%] desk:w-[min(480px,calc(var(--envelope-left)-128px))] desk:text-hero desk:leading-[1.45]">
            <p data-part="ink" className="m-0 text-ink">{head}</p>
            <p data-part="pale" className="absolute inset-0 m-0">{head}</p>
          </div>
          <div className={cx('relative mt-4 flex flex-1 flex-col overflow-hidden desk:mt-0', more || index > 0 ? 'justify-end' : 'justify-center')}>
            {light ? (
              <div data-part="letter" className="relative z-[2] mx-4 flex flex-col rounded-[4px] bg-paper px-6 pb-[142px] pt-5 text-ink will-change-transform in-data-[text-size=large]:max-md:mx-2 in-data-[text-size=large]:max-md:px-4 desk:mx-8 desk:px-8 desk:pb-[186px] desk:pt-6"><ThanksFace light={light} as="h2" wordRef={word} /></div>
            ) : <div data-part="letter" className="h-[300px]" />}
            <div data-part="env" aria-hidden="true" className="relative -mt-[126px] max-h-[210px] flex-[1_0_140px] desk:-mt-[166px] desk:max-h-[280px] desk:flex-[1_0_200px]">
              <Paper part="open" d="M0 100 L50 0 L100 100Z" fill="fill-tomoshibi" className="bottom-full z-0 -mb-px h-[56%] origin-bottom" />
              <Paper part="back" d="M0 0H100V100H0Z" fill="fill-on-night" className="top-0 z-[1] h-full" />
              <Paper part="cover" d="M0 0 L50 56 L100 0 V100 H0Z" fill="fill-tomoshibi" className="top-0 z-[3] h-full" />
              <Paper part="shut" d="M0 0 H100 L50 100Z" fill="fill-tomoshibi" className="top-0 z-[4] h-[62%] origin-top" />
            </div>
          </div>
          <div data-part="button" className="sticky bottom-6 z-[6] mt-4 flex rounded-tool shadow-[0_0_0_4px_var(--color-night-deep)] desk:bottom-10 desk:mt-6">
            <Button variant="light" className="flex-1" onClick={press}>{more ? t('next', { now: index + 1, all: letters.length }) : t('view')}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}
