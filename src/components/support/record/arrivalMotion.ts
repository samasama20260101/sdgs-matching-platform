// 届いたときの動き(しずく → 封筒 → 手紙 → 光 → 地球の灯り)の、時刻ごとの見た目。何をどの順で見せるかは src/lib/domain/arrival.ts、画面は RecordArrival.tsx。
// 動かすのは transform・opacity・clip-path だけ。1 つの丸い光が、しずくの中・封筒・飛ぶ光・灯りを通して残る
import type { Globe } from '@/lib/client/globe'
import type { Arrival } from '@/lib/domain/arrival'
import { SCENE_MS } from '@/lib/domain/arrival'
import { progress as seg } from '@/lib/domain/globe'

// 水面の高さ・しずくの高さ・沈む深さ・水面から青い帯までの深さ・画面の幅に入る波の山と谷の数(すべて px)
export type SeaShape = { surface: number; drop: number; sink: number; band: number; halves: number; wide: boolean }
export const seaShape = (wide: boolean, height: number): SeaShape => {
  if (!wide) return { surface: 330, drop: 120, sink: 740, band: 70, halves: 4, wide }
  const surface = Math.round(height * 0.46)
  return { surface, drop: 170, sink: surface + 520, band: 90, halves: 8, wide }
}
// しずくの絵の中の、光の中心と半径(高さに対する割合)
const CORE = { x: 0.3655, y: 0.67, r: 0.147 }

type Box = { x: number; y: number; w: number; h: number }
type Part = 'world' | 'namia' | 'drop' | 'light' | 'front' | 'head' | 'ink' | 'pale' | 'letter' | 'env' | 'open' | 'back' | 'cover' | 'shut' | 'button'
// 記録の画面の側で動かす所
export type RecordParts = { canvas: HTMLElement; top: HTMLElement; growth: HTMLElement | null; list: HTMLElement }

export class ArrivalMotion {
  private part: Record<Part, HTMLElement>
  private rings: HTMLElement[]
  private box: { head: Box; env: Box; letter: Box; canvas: Box; cx: number; cy: number; down: number } | null = null
  private landed = false

  constructor(private stage: HTMLElement, private record: RecordParts, private globe: Globe, private arrival: Arrival, private sea: SeaShape, private onLand: () => void) {
    this.part = Object.fromEntries([...stage.querySelectorAll<HTMLElement>('[data-part]')].map((el) => [el.dataset.part, el])) as Record<Part, HTMLElement>
    this.rings = [...stage.querySelectorAll<HTMLElement>('[data-ring]')]
  }

  private css(part: Part, style: Partial<CSSStyleDeclaration>) { Object.assign(this.part[part].style, style) }
  private show(part: Part, on: boolean) { this.part[part].style.visibility = on ? 'visible' : 'hidden' }

  // 置き場所を測る。場面の始まりと、手紙を入れ替えたときに呼ぶ
  measure() {
    const from = this.stage.getBoundingClientRect()
    const of = (el: Element): Box => {
      const r = el.getBoundingClientRect()
      return { x: r.left - from.left, y: r.top - from.top, w: r.width, h: r.height }
    }
    this.css('letter', { transform: 'none', clipPath: 'none' })
    const [head, env, letter, canvas] = [of(this.part.ink), of(this.part.env), of(this.part.letter), of(this.record.canvas)]
    this.box = { head, env, letter, canvas, cx: env.x + env.w / 2, cy: env.y + env.h / 2, down: env.y + 18 - letter.y }
    this.css('light', { left: `${env.x}px`, top: `${env.y}px`, width: `${env.w}px`, height: `${env.h}px` })
  }

  // shape: 0 で丸い光、1 で封筒の形
  private light(x: number, y: number, r: number, shape: number) {
    const { env, cx, cy } = this.box!
    const [inX, inY] = [(env.w / 2 - r) * (1 - shape), (env.h / 2 - r) * (1 - shape)]
    this.css('light', { transform: `translate(${x - cx}px, ${y - cy}px)`, clipPath: `inset(${inY}px ${inX}px round ${r * (1 - shape)}px)` })
  }
  // 手紙を下げる。封筒の底より下は切る
  private slide(y: number) {
    const { env, letter } = this.box!
    const over = letter.y + letter.h + y - (env.y + env.h - 1)
    this.css('letter', { transform: `translateY(${y}px)`, clipPath: over > 0 ? `inset(0 0 ${over}px 0)` : 'none' })
  }
  // 見出しは、波の線(y)より上を濃い字、下を白い字で見せる。同じ文を 2 枚重ね、線に沿って切り分ける
  private dive(y: number) {
    const { x, y: top } = this.box!.head
    const step = this.stage.clientWidth / this.sea.halves
    const wave = Array.from({ length: this.sea.halves }, (_, i) => `q${step / 2} ${i % 2 ? 14 : -14} ${step} 0`).join('')
    const side = (edge: number) => `path('M${-x} ${y - top}${wave}V${edge}H${-x}Z')`
    this.css('ink', { clipPath: side(-2000) })
    this.css('pale', { clipPath: side(2000) })
  }

  // しずくが海に落ちて沈み、中の光が封筒になって、手紙が出る。letter が false なら、白い光のまま
  fall(t: number, letter: boolean) {
    const { surface, drop, sink: depth, band, wide } = this.sea
    const { head, cx, cy, down } = this.box!
    const sink = depth * seg(t, 750, 2200, 'inOut')
    this.show('world', t < 2250)
    this.css('world', { transform: `translateY(${-sink}px)` })
    this.rings.forEach((ring, i) => {
      const q = seg(t, 600 + i * 200, 1800 + i * 200, 'out')
      ring.style.transform = `scale(${0.05 + q * 0.95})`
      ring.style.opacity = String(q <= 0 ? 0 : 1 - seg(t, 1500 + i * 150, 2100 + i * 150))
    })
    const fell = seg(t, 0, 600, 'in')
    const height = drop * (0.55 + 0.45 * seg(t, 700, 1900, 'inOut'))
    const bob = Math.sin(Math.PI * seg(t, 600, 1000)) * 16
    const core = fell < 1 ? -60 + fell * (surface + 60) : surface + bob + (cy - surface) * seg(t, 600, 2100, 'inOut')
    this.show('drop', t < 2350)
    this.css('drop', { transform: `translate(${cx - drop * CORE.x}px, ${core - drop * CORE.y}px) scale(${height / drop})`, opacity: String(1 - seg(t, 2100, 2350)) })
    this.show('light', !letter || t < 2760)
    this.css('light', { zIndex: t < 2100 ? '2' : '5', opacity: String(letter ? 1 - seg(t, 2700, 2760) : 1) })
    this.light(cx, core, height * CORE.r, letter ? seg(t, 2250, 2700, 'inOut') : 0)
    this.dive(surface + band - sink)
    // ナミアは、見出しに重なる前に消す
    this.css('namia', { opacity: String(1 - seg(sink, 0, Math.max(24, surface + (wide ? 600 : -84) - head.y - head.h))) })
    this.css('button', { boxShadow: t < 2250 ? 'none' : '' })
    if (!letter) return
    const on = t >= 2700
    for (const part of ['back', 'cover', 'open'] as const) this.show(part, on)
    this.show('shut', on && t < 3000)
    this.css('shut', { transform: `scaleY(${1 - seg(t, 2850, 3000, 'in')})` })
    this.css('open', { transform: `scaleY(${seg(t, 3000, 3150, 'out')})` })
    // 手紙の文は、見える前から読み上げの対象に入れておくので、visibility でなく opacity で隠す
    this.css('letter', { opacity: t >= 3000 ? '1' : '0' })
    this.slide(down * (1 - seg(t, 3100, 4000, 'out')))
  }

  // 手紙が下がり(half まで)、替わった手紙が上がる
  swap(t: number) {
    const half = SCENE_MS.swap / 2
    this.slide(this.box!.down * (t < half ? seg(t, 0, half, 'in') : 1 - seg(t, half, SCENE_MS.swap, 'out')))
  }

  // 「ありがとう」のない解決。海に沈むまでは同じで、白い光のまま地球へ飛ぶ
  bare(t: number) {
    this.fall(Math.min(t, 2200), false)
    if (t >= 2200) this.fly(t - 1300, true)
  }

  // 手紙が封筒に戻り、光になって地球へ飛ぶ。着くと灯りがともり、波が広がる
  fly(t: number, bare = false) {
    const { cx, cy, down, canvas } = this.box!
    const { target, fresh, late } = this.arrival
    this.stage.style.background = 'transparent'
    this.show('world', false)
    const [leave, gone] = bare ? [900, 1100] : [0, 300]
    this.css('head', { opacity: String(1 - seg(t, leave, gone)) })
    this.css('button', { opacity: String(1 - seg(t, leave, gone - 60)) })
    this.show('button', t < gone)
    this.show('drop', bare && t < 980)
    if (bare) this.css('drop', { opacity: String(1 - seg(t, 900, 980)) })
    else {
      this.slide(down * seg(t, 0, 400, 'in'))
      this.css('letter', { opacity: t < 420 ? '1' : '0' })
      this.show('open', t < 480)
      this.css('open', { transform: `scaleY(${1 - seg(t, 380, 480)})` })
      this.show('shut', t >= 480 && t < 640)
      this.css('shut', { transform: `scaleY(${seg(t, 480, 580, 'out')})` })
      this.show('back', t < 640)
      this.show('cover', t < 640)
    }
    const landed = t >= 1500
    const to = this.globe.where(target)
    const way = seg(t, 900, 1500, 'inOut')
    const r0 = this.sea.drop * CORE.r
    this.show('light', !landed && (bare || t >= 600))
    this.css('light', { opacity: '1', background: t >= 960 ? this.globe.colorOf(target) : '' })
    this.light(
      cx + (canvas.x + to.x - cx) * way,
      cy + (canvas.y + to.y - cy) * way - 44 * Math.sin(Math.PI * way),
      r0 + (to.r - r0) * seg(t, 900, 1500),
      bare ? 0 : 1 - seg(t, 640, 960, 'inOut'),
    )
    const { top, growth, list } = this.record
    // 見出しが消えてから、記録の題と件数を出す(同じ所に重なるため)
    top.style.opacity = String(bare ? seg(t, 1100, 1350) : seg(t, 650, 950))
    if (growth) growth.style.opacity = String(seg(t, 1500, 1700))
    const rest = 1 - seg(t, 1650, 2380, 'out')
    list.style.transform = this.sea.wide ? `translateX(${100 * rest}%)` : `translateY(${340 * rest}px)`
    const rise = bare ? 900 : 500
    this.globe.draw({
      alpha: seg(t, rise, 1300),
      zoom: 0.9 + 0.1 * seg(t, rise, 1450, 'out'),
      hidden: landed ? undefined : new Set(fresh),
      pale: landed ? undefined : new Set(late),
      pulse: { light: target, q: seg(t, 1500, 2100, 'out') },
      wave: t >= SCENE_MS.fly ? undefined : { reach: landed ? 2.8 * seg(t, 1500, 2400) : -1, light: target },
    })
    if (landed && !this.landed) {
      this.landed = true
      this.onLand()
    }
  }

  // 飛ぶ先の灯りがないとき。手紙の層ごと薄くして、下の記録の画面を出す
  leave(t: number) { this.stage.style.opacity = String(1 - seg(t, 0, SCENE_MS.leave)) }

  // 記録の画面に付けた物を外す
  clear() {
    this.record.top.style.opacity = ''
    if (this.record.growth) this.record.growth.style.opacity = ''
    this.record.list.style.transform = ''
    this.globe.draw()
  }
}
