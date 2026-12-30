// 画面の部品を、押したり書いたりしながら確かめるための小さな描画(テストだけで使う)。
// ブラウザの代わりなので、大きさ・CSS は見ない。フォーカスは、ref から .focus() を呼んだ物だけを focused() で見られる。使えるのは下の hooks だけ(ほかを使う部品は stubModules で差し替える)。
// 部品より先に読み込む(React の hooks を差し替える)
import React, { Fragment, isValidElement, type ReactNode } from 'react'

type Effect = { deps?: readonly unknown[]; run: (() => void | (() => void)) | null; cleanup?: void | (() => void) }
type Instance = { type: unknown; slots: unknown[]; effects: Effect[]; seen: boolean }
export type Host = { tag: string; props: Record<string, unknown>; children: (Host | string)[] }

let now: { instance: Instance; at: number; dirty: () => void } | null = null
const same = (a?: readonly unknown[], b?: readonly unknown[]) => a !== undefined && b !== undefined && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
function slot<T>(make: () => T): { slots: unknown[]; at: number; dirty: () => void; value: T } {
  if (!now) throw new Error('描画の外で hook を使った')
  const { instance, dirty } = now
  const at = now.at++
  if (at >= instance.slots.length) instance.slots.push(make())
  return { slots: instance.slots, at, dirty, value: instance.slots[at] as T }
}
function memo<T>(make: () => T, deps?: readonly unknown[]): T {
  const s = slot<{ deps?: readonly unknown[]; value: T } | null>(() => null)
  if (s.value && same(s.value.deps, deps)) return s.value.value
  const value = make()
  s.slots[s.at] = { deps, value }
  return value
}
function effect(run: () => void | (() => void), deps?: readonly unknown[]) {
  const s = slot<Effect>(() => ({ run: null }))
  if (s.value.run !== null || !same(s.value.deps, deps)) Object.assign(s.value, { deps, run })
  if (!now?.instance.effects.includes(s.value)) now?.instance.effects.push(s.value)
}
let ids = 0
Object.assign(React, {
  useState: (initial: unknown) => {
    const s = slot(() => (typeof initial === 'function' ? (initial as () => unknown)() : initial))
    return [s.value, (next: unknown) => {
      s.slots[s.at] = typeof next === 'function' ? (next as (v: unknown) => unknown)(s.slots[s.at]) : next
      s.dirty()
    }]
  },
  useRef: (initial: unknown) => slot(() => ({ current: initial })).value,
  useMemo: memo,
  useCallback: (fn: unknown, deps?: readonly unknown[]) => memo(() => fn, deps),
  useId: () => slot(() => `id${ids++}`).value,
  useEffect: effect,
  useLayoutEffect: () => undefined,
  use: (p: { value?: unknown }) => p.value,
})

// ref に渡す、要素の代わり。探せるのは「タグの名前」と「[属性="値"]」を「,」でつないだ物だけ
const matches = (h: Host, selector: string) => selector.split(',').some((one) => {
  const attribute = one.trim().match(/^\[([a-z-]+)="([^"]*)"\]$/)
  return attribute ? String(h.props[attribute[1]]) === attribute[2] : h.tag === one.trim()
})
const findIn = (h: Host, selector: string): Host | null => {
  for (const c of h.children) {
    if (typeof c === 'string') continue
    if (matches(c, selector)) return c
    const inside = findIn(c, selector)
    if (inside) return inside
  }
  return null
}

const textOf = (node: Host | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''))

export function mount(element: ReactNode) {
  let instances = new Map<string, Instance>()
  let tree: (Host | string)[] = []
  let dirty = true
  let focused: Host | null = null
  let scrolledTo: Host | null = null
  const elementOf = (h: Host): object => ({
    matches: (selector: string) => matches(h, selector),
    querySelector: (selector: string) => { const found = findIn(h, selector); return found && elementOf(found) },
    focus: () => { focused = h },
    scrollIntoView: () => { scrolledTo = h },
    contains: () => false,
  })
  const setRefs = (n: Host | string) => {
    if (typeof n === 'string') return
    const ref = n.props.ref as { current: unknown } | null | undefined
    if (ref && typeof ref === 'object') ref.current = elementOf(n)
    n.children.forEach(setRefs)
  }
  const walk = (node: ReactNode, path: string, used: Map<string, Instance>): (Host | string)[] => {
    if (node === null || node === undefined || typeof node === 'boolean') return []
    if (typeof node === 'string' || typeof node === 'number') return [String(node)]
    if (Array.isArray(node)) return node.flatMap((n: ReactNode, i) => walk(n, `${path}/${isValidElement(n) && n.key !== null ? `k${n.key}` : i}`, used))
    if (!isValidElement<Record<string, unknown>>(node)) throw new Error(`描けない物: ${path}`)
    const { type, props } = node
    const here = `${path}#${String(node.key ?? '')}`
    if (type === Fragment || type === React.Suspense) return walk(props.children as ReactNode, `${here}<>`, used)
    if (typeof type === 'string') return [{ tag: type, props, children: walk(props.children as ReactNode, `${here}${type}`, used) }]
    if (typeof type !== 'function') throw new Error(`描けない部品: ${path}`)
    const id = `${here}${type.name}`
    const old = instances.get(id)
    const instance: Instance = old?.type === type ? old : { type, slots: [], effects: [], seen: false }
    used.set(id, instance)
    const outer = now
    now = { instance, at: 0, dirty: () => { dirty = true } }
    let out: ReactNode
    try { out = (type as (p: unknown) => ReactNode)(props) } finally { now = outer }
    return walk(out, `${id}>`, used)
  }
  const render = () => {
    for (let i = 0; dirty; i++) {
      if (i > 50) throw new Error('描き直しが止まらない')
      dirty = false
      const used = new Map<string, Instance>()
      tree = walk(element, '', used)
      for (const [id, x] of instances) if (used.get(id) !== x) x.effects.forEach((e) => { if (e.cleanup) e.cleanup() })
      instances = used
      tree.forEach(setRefs)
      for (const x of used.values()) for (const e of x.effects) {
        if (!e.run) continue
        if (e.cleanup) e.cleanup()
        e.cleanup = e.run()
        e.run = null
      }
    }
  }
  const all = (match: (h: Host) => boolean) => {
    const found: Host[] = []
    const look = (n: Host | string) => { if (typeof n !== 'string') { if (match(n)) found.push(n); n.children.forEach(look) } }
    tree.forEach(look)
    return found
  }
  const settle = async (ms = 0) => {
    render()
    for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, i === 0 ? ms : 0)); render() }
  }
  render()
  return {
    settle,
    all,
    text: () => tree.map(textOf).join('|'),
    focused: () => focused,
    scrolledTo: () => scrolledTo,
    // 読み上げで知らせる欄に入っている文
    announced: () => all((h) => h.props.role === 'status').map(textOf).filter(Boolean),
    press: async (label: string) => {
      const button = all((h) => h.tag === 'button' && textOf(h) === label)[0]
      if (!button) throw new Error(`ボタンがない: ${label}`)
      if (button.props.disabled) throw new Error(`押せない: ${label}`)
      ;(button.props.onClick as () => void)()
      await settle()
    },
    fill: async (match: (h: Host) => boolean, change: { value?: string; checked?: boolean }) => {
      const field = all((h) => ['input', 'textarea', 'select'].includes(h.tag) && match(h))[0]
      if (!field) throw new Error('入力欄がない')
      ;(field.props.onChange as (e: unknown) => void)({ target: change })
      await settle()
    },
    unmount: () => { for (const x of instances.values()) x.effects.forEach((e) => { if (e.cleanup) e.cleanup() }); instances = new Map() },
  }
}
