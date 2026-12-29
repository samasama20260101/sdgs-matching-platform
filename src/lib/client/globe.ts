// 社会貢献の記録の地球を canvas に描く。形と置き場所の計算は src/lib/domain/globe.ts。
// 描くのは、頼まれたときと、動いているあいだだけ。ぼかしとグラデーションは使わない。色は globals.css の名前から読む
import { globeDots, lightAt, lightRadius, litDots, progress, shortestTurn, turns, turnTo, type GlobeLayout, type Point, type View } from '@/lib/domain/globe'
import { prefersReducedMotion, Ticker } from './ticker'

// 動きの途中の 1 コマ。渡さない項目は、止まっているときの形
export type GlobeFrame = {
  alpha?: number
  zoom?: number
  // まだともしていない灯り・まだ白い灯り(番号)
  hidden?: ReadonlySet<number>
  pale?: ReadonlySet<number>
  // 灯りから広がる輪(0〜1)
  pulse?: { light: number; q: number }
  // 点が光る波の先(ラジアン。-1 は、まだどの点も光っていない)と、波の中心の灯り
  wave?: { reach: number; light: number }
}
// 灯りの見せ方。none = ふつう / ring = 細い輪 / spot = 太い輪 / dim = 薄く
type Mark = 'none' | 'ring' | 'spot' | 'dim'

const FULL = Math.PI * 2
// 球の縁より少し内側に置く
const INSET = 0.985
const TURN_MS = 450
const SWEEP_MS = 700
const HIT = 24

let palette: Record<'sphere' | 'edge' | 'quiet' | 'lit' | 'thanked' | 'plain', string> | null = null
function colors() {
  if (palette) return palette
  const style = getComputedStyle(document.documentElement)
  const read = (name: string) => style.getPropertyValue(`--color-${name}`).trim()
  palette = { sphere: read('night'), edge: read('night-line'), quiet: read('on-night'), lit: read('lamp'), thanked: read('tomoshibi'), plain: read('leaf-soft') }
  return palette
}

export class Globe {
  // 回す・寄せる・波の動き。届いたときの動きは RecordArrival の時計が持つ
  readonly ticker = new Ticker()
  private drawn: (() => void) | null = null
  private link: (() => { x: number; top: number; bottom: number }) | null = null
  private canvas: HTMLCanvasElement | null = null
  private size = { w: 0, h: 0, k: 1 }
  private view: View = { cx: 0, cy: 0, r: 1 }
  private scale = 1
  private thanked: readonly boolean[] = []
  private ringed: ReadonlySet<number> = new Set()
  private lit = 0
  private spot = -1
  private opened = -1
  private grouped: ReadonlySet<number> | null = null
  private turn = 0
  private hits: { x: number; y: number; light: number }[] = []
  private frame: GlobeFrame = {}

  attach(canvas: HTMLCanvasElement | null) { this.canvas = canvas }
  // 描いたあとに呼ぶ(札と、手紙への線の位置を合わせる)
  whenDrawn(then: (() => void) | null) { this.drawn = then }
  // 開いている灯りと手紙を線で結ぶ。手紙の左の端と、線を付けてよい上と下(canvas の中の位置)を、描くたびに聞く
  connect(letter: (() => { x: number; top: number; bottom: number }) | null) { this.link = letter }

  // 灯り(古い順。黄色にするか)
  setLights(thanked: readonly boolean[], front = thanked.length - 1) {
    this.thanked = thanked
    this.turn = turnTo(front, thanked.length)
  }
  // 大きさが変わったら true。隠れているとき(0)は変えない
  resize(w: number, h: number): boolean {
    const canvas = this.canvas
    const k = Math.min(2, window.devicePixelRatio || 1)
    if (!canvas || w === 0 || h === 0 || (canvas.width === Math.round(w * k) && canvas.height === Math.round(h * k))) return false
    this.size = { w, h, k }
    canvas.width = Math.round(w * k)
    canvas.height = Math.round(h * k)
    return true
  }
  place(layout: GlobeLayout) {
    this.view = { cx: layout.cx, cy: layout.cy, r: layout.r }
    this.scale = layout.scale
  }
  // 選んだ困りごとの灯りと、その人数
  select(lights: ReadonlySet<number>, people: number) {
    this.ringed = lights
    this.lit = litDots(people)
  }
  // 重ねている・開いている灯りと、重ねている困りごとの灯り
  point(spot: number, opened: number, grouped: ReadonlySet<number> | null) {
    this.spot = spot
    this.opened = opened
    this.grouped = grouped
  }

  get count(): number { return this.thanked.length }
  get radius(): number { return lightRadius(this.thanked.length) * this.scale }
  // 灯りの、canvas の中の位置と半径
  where(light: number): { x: number; y: number; r: number; front: boolean } {
    const p = lightAt(light, this.turn)
    return { x: this.view.cx + p.x * this.view.r * INSET, y: this.view.cy + p.y * this.view.r * INSET, r: this.radius * (0.6 + 0.4 * p.z), front: p.z >= 0.1 }
  }
  colorOf(light: number): string { return this.thanked[light] ? colors().thanked : colors().plain }
  // 近い灯り。押せる範囲は中心から 24px
  nearest(x: number, y: number): number {
    let best = -1
    let distance = HIT
    for (const h of this.hits) {
      const d = Math.hypot(h.x - x, h.y - y)
      if (d <= distance) { distance = d; best = h.light }
    }
    return best
  }

  // ---- 動き。動きを減らす設定では、終わりの形をすぐ出す
  private animate(ms: number, frame: (t: number) => void, end?: () => void) {
    if (!prefersReducedMotion()) return this.ticker.play(ms, frame, end)
    this.ticker.stop()
    frame(ms)
    end?.()
  }
  drag(from: number, pixels: number) {
    if (!turns(this.count)) return
    this.ticker.stop()
    this.turn = from + pixels / this.view.r
    this.draw()
  }
  get angle(): number { return this.turn }
  turnBy(amount: number) { this.move(null, this.turn + amount) }
  // 灯りを正面に出す(12 件までは回さない)
  face(light: number) { if (turns(this.count)) this.move(null, turnTo(light, this.count)) }
  // 地球の置き場所と向きを変える
  move(layout: GlobeLayout | null, turn: number, end?: () => void) {
    const from = { ...this.view }
    const start = this.turn
    const by = shortestTurn(start, turn)
    const to = layout ?? { ...from, scale: this.scale }
    this.scale = to.scale
    this.animate(TURN_MS, (t) => {
      const q = progress(t, 0, TURN_MS, 'inOut')
      this.view = { cx: from.cx + (to.cx - from.cx) * q, cy: from.cy + (to.cy - from.cy) * q, r: from.r + (to.r - from.r) * q }
      this.turn = start + by * q
      this.draw()
    }, end)
  }
  // 困りごとを選んだとき、その灯りから波が広がって点が光る
  sweep(light: number) {
    const start = this.turn
    const by = turns(this.count) ? shortestTurn(start, turnTo(light, this.count)) : 0
    this.animate(SWEEP_MS, (t) => {
      this.turn = start + by * progress(t, 0, TURN_MS, 'inOut')
      this.draw({ wave: { reach: progress(t, 0, SWEEP_MS, 'out') * 2.6, light } })
    }, () => {
      this.turn = start + by
      this.draw()
    })
  }

  private markOf(i: number): Mark {
    if (this.opened >= 0) return i === this.opened ? 'spot' : i === this.spot ? 'ring' : 'dim'
    if (this.spot >= 0) return i === this.spot ? 'spot' : 'dim'
    if (this.grouped) return this.grouped.has(i) ? 'ring' : 'dim'
    return this.ringed.has(i) ? 'ring' : 'none'
  }
  redraw() { this.draw(this.frame) }
  draw(frame: GlobeFrame = {}) {
    this.frame = frame
    const g = this.canvas?.getContext('2d')
    const { w, h, k } = this.size
    if (!g || w === 0) return
    const { alpha = 1, zoom = 1, hidden, pale, pulse, wave } = frame
    const c = colors()
    const { cx, cy } = this.view
    const r = this.view.r * zoom
    g.setTransform(k, 0, 0, k, 0, 0)
    g.clearRect(0, 0, w, h)
    this.hits = []
    if (alpha <= 0) return
    const circle = (x: number, y: number, radius: number) => { g.beginPath(); g.arc(x, y, radius, 0, FULL) }
    g.globalAlpha = alpha
    g.fillStyle = c.sphere
    circle(cx, cy, r)
    g.fill()
    g.strokeStyle = c.edge
    g.lineWidth = 1.5
    g.stroke()
    this.dots(g, { cx, cy, r }, alpha, wave ? { reach: wave.reach, from: lightAt(wave.light, this.turn) } : null)
    for (let i = 0; i < this.thanked.length; i++) {
      if (hidden?.has(i)) continue
      const p = lightAt(i, this.turn)
      if (p.z < 0.1) continue
      const mark = this.markOf(i)
      const x = cx + p.x * r * INSET
      const y = cy + p.y * r * INSET
      const radius = this.radius * (0.6 + 0.4 * p.z) * (mark === 'spot' ? 1.25 : 1)
      const color = this.thanked[i] && !pale?.has(i) ? c.thanked : c.plain
      g.globalAlpha = alpha * (mark === 'dim' ? 0.4 : 1)
      g.fillStyle = c.sphere
      circle(x, y, radius * 1.9)
      g.fill()
      g.fillStyle = color
      circle(x, y, radius)
      g.fill()
      g.strokeStyle = color
      if (mark === 'ring' || mark === 'spot') {
        g.lineWidth = mark === 'spot' ? 2.5 : 1.5
        circle(x, y, radius * (mark === 'spot' ? 1.8 : 1.65))
        g.stroke()
      }
      if (pulse?.light === i && pulse.q > 0 && pulse.q < 1) {
        g.globalAlpha = alpha * (1 - pulse.q)
        g.lineWidth = 2
        circle(x, y, radius + pulse.q * 60 * Math.max(1, this.view.r / 170))
        g.stroke()
      }
      this.hits.push({ x, y, light: i })
    }
    g.globalAlpha = 1
    if (this.link && this.opened >= 0) {
      const from = this.where(this.opened)
      const { x, top, bottom } = this.link()
      if (from.front && from.x < x) {
        g.strokeStyle = this.colorOf(this.opened)
        g.lineWidth = 1.5
        g.beginPath()
        g.moveTo(from.x + this.radius * 2.4, from.y)
        g.lineTo(x, Math.max(top, Math.min(bottom, from.y)))
        g.stroke()
      }
    }
    this.drawn?.()
  }

  // 手前の点。明るさごとに 1 つの道にまとめて塗る(1 コマの塗りは 8 回まで)
  private dots(g: CanvasRenderingContext2D, { cx, cy, r }: View, alpha: number, wave: { reach: number; from: Point } | null) {
    const { xyz, order } = globeDots()
    const c = colors()
    const cos = Math.cos(this.turn)
    const sin = Math.sin(this.turn)
    const grain = Math.max(1, this.view.r / 170)
    const styles: [string, number, number][] = [
      [c.quiet, 0.3, 0.85], [c.quiet, 0.42, 1], [c.quiet, 0.55, 1.15],
      [c.lit, 0.55, 1], [c.lit, 0.8, 1.35], [c.lit, 1, 1.6],
      ['#fff', 0.6, 1.2], ['#fff', 0.95, 1.8],
    ]
    const paths = styles.map(() => new Path2D())
    for (let i = 0; i < order.length; i++) {
      const px = xyz[i * 3]
      const pz = xyz[i * 3 + 2]
      const z = pz * cos - px * sin
      if (z <= 0.02) continue
      const x = px * cos + pz * sin
      const y = xyz[i * 3 + 1]
      let on = order[i] < this.lit
      let edge = false
      if (wave) {
        const away = Math.acos(Math.max(-1, Math.min(1, x * wave.from.x + y * wave.from.y + z * wave.from.z)))
        edge = Math.abs(away - wave.reach) < 0.13
        on = on && away < wave.reach
      }
      const style = edge ? (z > 0.5 ? 7 : 6) : (on ? 3 : 0) + (z > 0.75 ? 2 : z > 0.4 ? 1 : 0)
      const dot = styles[style][2] * grain
      const X = cx + x * r * INSET
      const Y = cy + y * r * INSET
      paths[style].moveTo(X + dot, Y)
      paths[style].arc(X, Y, dot, 0, FULL)
    }
    paths.forEach((path, i) => {
      g.globalAlpha = styles[i][1] * alpha
      g.fillStyle = styles[i][0]
      g.fill(path)
    })
  }
}
