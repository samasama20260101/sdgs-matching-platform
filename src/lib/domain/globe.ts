// 社会貢献の記録の地球(灯り 1 つ = 解決に関わった相談 1 件)の、形と置き場所の計算。描くのは src/lib/client/globe.ts。
// 灯りの位置は、古い順の番号だけから決まる。件数が増えても、前の灯りは動かない。相談のあった場所とは関係ない
export type Point = { x: number; y: number; z: number }
// 中心と半径(CSS の px)
export type View = { cx: number; cy: number; r: number }

const RAD = Math.PI / 180
const frac = (x: number) => x - Math.floor(x)
const clamp = (x: number) => Math.max(0, Math.min(1, x))

// ここまでは、灯りをすべて手前に置き、地球を回さない。増えた分は、球の残りの側に置く
export const FRONT_LIGHTS = 12
export const turns = (count: number): boolean => count > FRONT_LIGHTS

// 0 から始まる番号の灯りの、経度と緯度(ラジアン)。1 つ目は中央の少し上。黄金比に近い無理数で散らすので、続きの番号が隣り合わない
export function lightAngles(i: number): { lon: number; lat: number } {
  const lon = i < FRONT_LIGHTS ? -48 + 96 * frac(i * 0.7549 + 0.5) : 58 + 244 * frac(i * 0.7549 + 0.13)
  return { lon: lon * RAD, lat: (i === 0 ? 4 : -40 + 80 * frac(i * 0.5698 + 0.6)) * RAD }
}
// turn だけ回した地球の上の位置。z が 0 より大きければ手前
export function lightAt(i: number, turn: number): Point {
  const { lon, lat } = lightAngles(i)
  return { x: Math.sin(lon + turn) * Math.cos(lat), y: -Math.sin(lat), z: Math.cos(lon + turn) * Math.cos(lat) }
}
// その灯りを正面に出す回し方。12 件までは回さない
export const turnTo = (i: number, count: number): number => (turns(count) && i >= 0 ? -lightAngles(i).lon : 0)
// 近い方へ回す量
export function shortestTurn(from: number, to: number): number {
  const all = Math.PI * 2
  return ((((to - from + Math.PI) % all) + all) % all) - Math.PI
}
export const lightRadius = (count: number): number => (count <= FRONT_LIGHTS ? 9 : count <= 60 ? 7 : 4.5)

// 球の上に等しい間隔で並べた点。描くのは手前の半分(約 1,700)だけ
export const DOT_COUNT = 3400
// 点 1 つが 100 万人
export const PEOPLE_PER_DOT = 1_000_000
export const litDots = (people: number): number => Math.min(DOT_COUNT, Math.round(people / PEOPLE_PER_DOT))

// xyz = 点の位置(3 つずつ) / order = 光らせる順。決まった種で混ぜるので、毎回同じ点が、かたよらずに光る
let built: { xyz: Float32Array; order: Uint16Array } | null = null
export function globeDots(): { xyz: Float32Array; order: Uint16Array } {
  if (built) return built
  const xyz = new Float32Array(DOT_COUNT * 3)
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < DOT_COUNT; i++) {
    const y = 1 - (2 * (i + 0.5)) / DOT_COUNT
    const r = Math.sqrt(1 - y * y)
    xyz.set([Math.sin(i * golden) * r, y, Math.cos(i * golden) * r], i * 3)
  }
  const order = Uint16Array.from({ length: DOT_COUNT }, (_, i) => i)
  let seed = 7
  for (let i = DOT_COUNT - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647
    const j = seed % (i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  built = { xyz, order }
  return built
}

// 画面の形ごとの、地球の置き場所。w・h は canvas の大きさ
//   phone: 767px まで。canvas の高さは CSS が決める(半径 × 2 + 24。0 件は 350px) / tablet: 1079px まで。左に件数、右に地球(本文の段 640px の右の端にそろえる)
//   desk: 1080px から。紺の面いっぱい / public: 公開ページの左の面
export type GlobeShape = 'phone' | 'tablet' | 'desk' | 'deskEmpty' | 'public'
export type GlobeLayout = View & { scale: number }
export function globeLayout(shape: GlobeShape, w: number, h: number, empty = false): GlobeLayout {
  switch (shape) {
    case 'phone':
      return { cx: w / 2, cy: h / 2, r: Math.max(40, Math.min(empty ? 163 : 146, w / 2 - (empty ? 32 : 47))), scale: 1 }
    case 'tablet':
      return { cx: (w - 640) / 2 + 420, cy: h / 2 + 8, r: 220, scale: 1.2 }
    case 'desk':
      return { cx: w * 0.56, cy: h / 2 + 20, r: Math.min(h * 0.395, w * 0.36), scale: 1.35 }
    case 'deskEmpty':
      return { cx: w * 0.68, cy: h / 2, r: Math.min(h * 0.42, w * 0.243), scale: 1.35 }
    case 'public':
      return { cx: w / 2, cy: h / 2, r: Math.min(h * 0.383, w * 0.4), scale: 1.35 }
  }
}
// パソコンの幅で 1 件を横に開いたときの、手紙の幅と左の端、寄せた地球の置き場所
export function openedLayout(w: number, h: number): { left: number; width: number; globe: GlobeLayout } {
  const width = Math.min(400, Math.round(w * 0.44))
  const left = w - 32 - width
  return { left, width, globe: { cx: left / 2, cy: h * 0.59, r: Math.min(h * 0.31, (left - 48) / 2), scale: 1.35 } }
}

type Ease = 'in' | 'out' | 'inOut'
// 時刻 t が a から b のどこまで進んだか(0〜1)
export function progress(t: number, a: number, b: number, ease?: Ease): number {
  const x = clamp((t - a) / (b - a))
  if (ease === 'in') return x * x
  if (ease === 'out') return 1 - (1 - x) ** 3
  if (ease === 'inOut') return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2
  return x
}
