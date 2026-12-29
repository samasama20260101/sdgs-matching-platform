// 「わたしの社会貢献」を開いたとき、まだ見せていない解決と「ありがとう」を、しずく → 手紙 → 地球の灯りで見せる順番と時間。
// 動きの中身は src/components/support/record/arrivalMotion.ts。ここは、何を・どの順で・何ミリ秒かだけを決める
import type { Light, Unseen } from './lights'

// fall: しずくが落ちて、封筒が開き、手紙が出る / swap: 次の手紙に入れ替える / fly: 手紙が光になり、地球の灯りになる / bare: 「ありがとう」のない解決(封筒にならず、白い光のまま地球へ)
export const SCENE_MS = { fall: 4000, swap: 300, fly: 2400, bare: 3700 } as const
export type Scene = keyof typeof SCENE_MS
// 入れ替えの動きを付けるのは 3 通目まで。4 通目からは、すぐ入れ替える(動きの合計を 7 秒までにするため)
const MOVING_LETTERS = 3
export const swapMs = (letter: number): number => (letter < MOVING_LETTERS ? SCENE_MS.swap : 0)

export type Arrival = {
  // 読む手紙(古い順)。「ありがとう」が届いた分だけ
  letters: Light[]
  // 光が飛ぶ先(lights の番号)。いちばん新しい 1 件
  target: number
  // 着地したときに、新しくともる灯りと、白から黄色に変わる灯り(lights の番号)
  fresh: number[]
  late: number[]
}

export function arrivalOf(lights: readonly Light[], unseen: Unseen): Arrival | null {
  const indexes = (keys: readonly string[]) => lights.flatMap((l, i) => (keys.includes(l.key) ? [i] : []))
  const fresh = indexes(unseen.keys)
  const thanked = indexes(unseen.thanksKeys)
  if (fresh.length + thanked.length === 0) return null
  return { letters: thanked.map((i) => lights[i]), target: (fresh.length > 0 ? fresh : thanked).at(-1)!, fresh, late: thanked.filter((i) => !fresh.includes(i)) }
}

// 動いている時間の合計(手紙を読む時間は入れない)
export function movingMs(a: Arrival): number {
  if (a.letters.length === 0) return SCENE_MS.bare
  return SCENE_MS.fall + a.letters.slice(1).reduce((ms, _, i) => ms + swapMs(i + 1), 0) + SCENE_MS.fly
}
