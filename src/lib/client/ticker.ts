// 動きの時計。1 度に 1 つの動きだけを、requestAnimationFrame で進める。止まっているあいだは次のコマを予約しない。
// タブを隠したとき・画面の外に出たとき(suspend)は時計を止め、戻ったら続きから動かす
type Run = { ms: number; frame: (t: number) => void; end?: () => void }
type Clock = { now: () => number; request: (f: () => void) => number; cancel: (id: number) => void }

const browser: Clock = { now: () => performance.now(), request: (f) => requestAnimationFrame(f), cancel: (id) => cancelAnimationFrame(id) }

export class Ticker {
  private run: Run | null = null
  private at = 0
  private last = 0
  private id = 0
  private held = new Set<string>()
  constructor(private clock: Clock = browser) {}

  get running(): boolean { return this.run !== null }

  // 前の動きは、途中でやめて入れ替える(前の end は呼ばない)
  play(ms: number, frame: (t: number) => void, end?: () => void): void {
    this.stop()
    this.run = { ms, frame, end }
    this.at = 0
    this.last = this.clock.now()
    this.step()
  }
  // 終わりの形まで進めて、終える
  finish(): void {
    const run = this.run
    if (!run) return
    this.stop()
    run.frame(run.ms)
    run.end?.()
  }
  stop(): void {
    this.clock.cancel(this.id)
    this.run = null
  }
  // why: 止めた理由。理由がすべてなくなったら、続きから動かす
  suspend(why: string): void {
    this.held.add(why)
    this.clock.cancel(this.id)
  }
  resume(why: string): void {
    if (!this.held.delete(why) || this.held.size > 0 || !this.run) return
    this.last = this.clock.now()
    this.step()
  }

  private step = (): void => {
    const run = this.run
    if (!run) return
    const now = this.clock.now()
    if (this.held.size === 0) this.at = Math.min(run.ms, this.at + now - this.last)
    this.last = now
    if (this.at >= run.ms) return this.finish()
    run.frame(this.at)
    // frame の中で、ほかの動きに替わることがある
    if (this.run === run && this.held.size === 0) this.id = this.clock.request(this.step)
  }
}

// 要素が画面の外にあるあいだと、タブを隠しているあいだ、時計を止める。戻り値で見るのをやめる
export function pauseWhenHidden(element: Element, tickers: readonly Ticker[]): () => void {
  const set = (why: string, hidden: boolean) => { for (const t of tickers) if (hidden) t.suspend(why); else t.resume(why) }
  const onVisibility = () => set('tab', document.hidden)
  const observer = new IntersectionObserver((entries) => set('offscreen', !entries.at(-1)!.isIntersecting))
  onVisibility()
  observer.observe(element)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    observer.disconnect()
    document.removeEventListener('visibilitychange', onVisibility)
  }
}

export const prefersReducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches
