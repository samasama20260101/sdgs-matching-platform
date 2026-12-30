'use client'

// v2.0 の画面の部品。色・角・書体・文字の大きさは globals.css のトークンの名前だけを使う。
// 見た目の決まり(紺の面は 1 画面に 1 つ・太字は題と押す所だけ・白い面と線で区切る)は docs/ui_rules.md(#219)
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { labelSpacing } from '@/lib/domain/labelSpacing'
import { LineIcon } from './LineIcon'

// 相談する側と支える側。#219 で見た目の差をなくしたので、今は形を変えない(呼び出し側の指定は残っている)
export type Tone = 'consult' | 'support'

// 選んだもの。小さな選択肢は紺で塗り、大きな選択肢は紺の枠と淡い面で示す(#219。黄色は選択に使わない)
export const chipOn = 'border border-night bg-night text-white'
export const chipOff = 'border border-field bg-paper text-ink'
export const choiceOn = 'border border-night bg-kinari text-ink shadow-[inset_0_0_0_1px_var(--color-night)]'
export const choiceOff = 'border border-field bg-paper text-ink'

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ')
}

// 中の文字をつなげて、文字数で字間を決める(アイコンは数えない)。文章に近い長さなら広げない
function textOf(node: ReactNode): string {
  return Children.toArray(node).map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : '')).join('')
}
export function spacingOf(children: ReactNode): string {
  return labelSpacing(textOf(children))
}

// 画面の一番外。左右の余白と本文の段の幅を持つ(globals.css の app-frame)。
// wide: 2 列で使う運営の編集画面(お知らせ)だけ。ほかの画面は 1 列の 640px
export function Screen({ wide = false, children }: { tone?: Tone; wide?: boolean; children: ReactNode }) {
  return <div className={cx('app-frame min-h-dvh bg-paper pb-28 text-body text-ink desk:pb-16', wide && '[--frame-width:72rem]')}>{children}</div>
}

// 紺の面。1 画面に 1 つだけ、いちばん先に見る物を入れる。中身は本文の段にそろう
export function NightBand({ children, label, className }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <section aria-label={label} className="app-bleed bg-night text-white">
      <div className={cx('flex flex-col gap-4 py-6 desk:py-8', className)}>{children}</div>
    </section>
  )
}

// まとまりを囲む枠。相談する側で、いま見ている所の境界をはっきりさせる(#219、2026-12-23 代表)。上の帯に名前、中に中身を入れる。
// turn: 相談者が次にすること。黄色(1 画面に 1 つ) / plain: ほかのまとまり / done: 解決・済んだこと / alert: 取り消し
type FrameKind = 'turn' | 'plain' | 'done' | 'alert'
const FRAME_STYLES: Record<FrameKind, { box: string; bar: string }> = {
  turn: { box: 'border-[3px] border-tomoshibi', bar: 'bg-tomoshibi text-ink' },
  plain: { box: 'border-2 border-line-strong', bar: 'bg-kinari-deep text-ink' },
  done: { box: 'border-2 border-leaf', bar: 'bg-leaf-soft text-leaf-ink' },
  alert: { box: 'border-2 border-coral', bar: 'bg-coral-soft text-coral-ink' },
}
// list: 中身が行の並びのとき。1 行ずつ線で区切り、上下の余白は行が持つ
export function Frame({ kind = 'plain', title, level = 2, aside, list = false, children }: { kind?: FrameKind; title: ReactNode; level?: 1 | 2; aside?: ReactNode; list?: boolean; children: ReactNode }) {
  const Tag = level === 1 ? 'h1' : 'h2'
  return (
    <section className={cx('overflow-clip rounded-tool bg-paper', FRAME_STYLES[kind].box)}>
      <div className={cx('flex min-h-[48px] items-center gap-2 px-4 py-2', FRAME_STYLES[kind].bar)}>
        <Tag className={cx('m-0 text-lead font-bold leading-[1.5]', spacingOf(title))}>{title}</Tag>
        {aside && <span className="ml-auto flex min-w-0 items-center">{aside}</span>}
      </div>
      <div className={cx('flex flex-col px-4', list ? 'divide-y divide-line' : 'gap-4 py-4')}>{children}</div>
    </section>
  )
}

// 何段目かの帯(相談を書く・はじめる・体験)。読み上げには文字で伝え、帯は飾り
export function StepBar({ label, step, total }: { label?: string; step: number; total: number }) {
  return (
    <div className="flex flex-col gap-2">
      {label && <span className="text-note text-mist">{label}</span>}
      <Lamps count={total} lit={step} />
    </div>
  )
}

// 進み具合の帯。済んだ段といまの段を塗る。紺の面の上(onNight)は灯の黄色、白い面の上は紺(黄色は白の上で見えにくい)。
// labels を渡すと帯の下に名前を出す。strong: 相談の画面。帯を太くし、済んだ段を緑、いまの段を黄色で塗り分ける(いまの段は太い字でも示す)
export function Lamps({ count, lit, labels, current, label, onNight = false, strong = false }: { count: number; lit: number; labels?: string[]; current?: number; label?: string; onNight?: boolean; strong?: boolean }) {
  const bar = (i: number) => {
    if (strong) return i === current ? 'h-2 rounded-[2px] bg-tomoshibi ring-1 ring-ink' : i < lit ? 'h-2 rounded-[2px] bg-leaf' : 'h-2 rounded-[2px] bg-line-strong'
    return cx('h-1', i < lit ? (onNight ? 'bg-tomoshibi' : 'bg-night') : onNight ? 'bg-night-line' : 'bg-line')
  }
  return (
    <ol className="m-0 flex list-none gap-1 p-0" aria-label={label} aria-hidden={labels ? undefined : true}>
      {Array.from({ length: count }, (_, i) => (
        // 名前を出すときは、名前の長さに合わせて幅を分ける(等分だと、スペイン語の長い名前が隣に重なる)
        <li key={i} className={cx('flex min-w-0 flex-col gap-2', labels ? 'flex-auto hyphens-auto' : 'flex-1')} aria-current={current === i ? 'step' : undefined}>
          <span aria-hidden className={bar(i)} />
          {/* 文字「大きい」では字間を広げない(360px で、段の名前が途中で折れる) */}
          {labels && <span className={cx('text-note in-data-[text-size=large]:tracking-normal!', spacingOf(labels[i]), current === i ? 'font-bold' : onNight ? 'text-on-night' : 'text-mist')}>{labels[i]}</span>}
        </li>
      ))}
    </ol>
  )
}

// size: 見出しの段(level)と違う大きさで出すとき。段は読み上げの構造、大きさは見た目
// sentence: 相談の題のように、人が書いた文を出すとき(字間を広げない)
export function Heading({ children, level = 1, size = level, sentence = false, className }: { children: ReactNode; level?: 1 | 2 | 3; size?: 1 | 2 | 3; sentence?: boolean; className?: string }) {
  const styles = { 1: 'text-title leading-[1.5]', 2: 'text-head leading-[1.6]', 3: 'text-lead leading-[1.6]' }
  const Tag = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3'
  return <Tag className={cx('m-0 font-heading font-bold text-pretty', styles[size], !sentence && spacingOf(children), className)}>{children}</Tag>
}

export function Lead({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx('m-0 text-body leading-[1.8] text-pretty text-ink-soft', className)}>{children}</p>
}

// 入力や選ぶ所のまとまりに付ける名前(TextField などの label と同じ見た目)
export function FieldName({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('text-body font-bold', spacingOf(children), className)}>{children}</span>
}

// 画面の中のまとまりの名前
export function SectionLabel({ children }: { children: ReactNode }) {
  return <span className={cx('block text-lead font-bold leading-[1.6] text-ink', spacingOf(children))}>{children}</span>
}

// light・lightOutline は紺の面の上だけで使う。quiet は 2 番目の操作(文字だけのリンク)
type ButtonVariant = 'night' | 'outline' | 'quiet' | 'danger' | 'light' | 'lightOutline'
const BUTTON_BASE = 'inline-flex items-center justify-center gap-2 text-center text-body text-balance [word-break:auto-phrase] transition-colors disabled:cursor-not-allowed'
const BUTTON_STYLES: Record<ButtonVariant, string> = {
  night: 'min-h-[48px] rounded-tool py-2 bg-night px-4 desk:px-6 font-bold text-white hover:bg-night-soft disabled:bg-line disabled:text-mist',
  outline: 'min-h-[48px] rounded-tool py-2 border border-field bg-paper px-4 desk:px-6 font-bold text-ink hover:bg-kinari disabled:text-mist',
  quiet: 'min-h-[44px] text-night underline underline-offset-4 hover:text-night-soft disabled:text-mist',
  danger: 'min-h-[48px] rounded-tool py-2 border border-coral bg-paper px-4 desk:px-6 font-bold text-coral hover:bg-coral-soft disabled:opacity-60',
  light: 'min-h-[48px] rounded-tool py-2 bg-white px-4 desk:px-6 font-bold text-night hover:bg-kinari disabled:opacity-60',
  lightOutline: 'min-h-[48px] rounded-tool py-2 border border-heat-3 px-4 desk:px-6 font-bold text-white hover:bg-night-soft disabled:opacity-60',
}

// リンク(<Link>・<a>)をボタンの見た目にするときの class
export function buttonClass(variant: ButtonVariant = 'night', className?: string): string {
  return cx(BUTTON_BASE, BUTTON_STYLES[variant], variant !== 'quiet' && 'no-underline', className)
}

export function Button({
  variant = 'night',
  tone,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; tone?: Tone }) {
  void tone
  return (
    <button type="button" {...rest} className={buttonClass(variant, cx(spacingOf(children), className))}>
      {children}
    </button>
  )
}

// 枠で囲む面。入力のまとまりや、本文と別の知らせに使う。一覧の 1 件ずつには使わず、Rows で線を引いて並べる
export function Card({ className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return <div className={cx('rounded-tool border border-line bg-paper', className)}>{children}</div>
}

// 一覧。1 件ごとに線を引いて並べる(<li> を入れる)
export function Rows({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return <ul aria-label={label} className={cx('m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0', className)}>{children}</ul>
}

// 押すと開く行の右の印
export function RowArrow({ className }: { className?: string }) {
  return <LineIcon name="right" size={20} className={cx('shrink-0', className)} />
}

// 題の下に並べる短い事実(社会課題・地域・印)。面で塗らず、文字と間隔だけで分ける
export function Facts({ children, onNight = false, className }: { children: ReactNode; onNight?: boolean; className?: string }) {
  return <span className={cx('flex flex-wrap items-center gap-x-4 gap-y-1 tracking-some', onNight ? 'text-body text-on-night' : 'text-note text-mist', className)}>{children}</span>
}

// 事実の 1 つ。色は意味のあるときだけ(緊急・解決・済んだこと)。Facts の中に並べる
export function Chip({ children, color = 'steel', className }: { children: ReactNode; color?: 'steel' | 'lamp' | 'tomoshibi' | 'dawn' | 'leaf' | 'coral' | 'night' | 'outline'; className?: string }) {
  const styles = {
    steel: 'text-mist',
    outline: 'text-mist',
    lamp: 'text-ink',
    dawn: 'text-ink',
    night: 'font-bold text-night',
    // こちらが返す番。黄色は白の上で見えにくいので、点だけに使う(紺の輪で囲む)
    tomoshibi: "gap-2 font-bold text-ink before:h-2 before:w-2 before:rounded-full before:bg-tomoshibi before:ring-[1.5px] before:ring-night before:content-['']",
    leaf: 'text-leaf-ink',
    coral: 'font-bold text-coral',
  }
  return <span className={cx('inline-flex items-center text-note', styles[color], spacingOf(children) && 'tracking-some', className)}>{children}</span>
}

// 2〜3 個から 1 つを選ぶ切り替え。いる場所の切り替え(tablist)と、値を選ぶもの(radiogroup)で読み上げの役を変える
export function Segmented<T extends string>({ label, options, value, onChange, onNight = false, role = 'radiogroup', className }: { label: string; options: readonly { key: T; text: string }[]; value: T; onChange: (v: T) => void; onNight?: boolean; role?: 'radiogroup' | 'tablist'; className?: string }) {
  const tab = role === 'tablist'
  return (
    <div role={role} aria-label={label} className={cx('inline-flex rounded-tool border p-px', onNight ? 'border-night-line' : 'border-line', className)}>
      {options.map((o) => {
        const on = o.key === value
        return (
          <button
            key={o.key}
            type="button"
            role={tab ? 'tab' : 'radio'}
            aria-selected={tab ? on : undefined}
            aria-checked={tab ? undefined : on}
            onClick={() => onChange(o.key)}
            className={cx('min-h-[40px] whitespace-nowrap rounded-[6px] px-4 text-body', spacingOf(o.text), on && 'font-bold', onNight ? (on ? 'bg-white text-ink' : 'text-white') : on ? 'bg-night text-white' : 'text-ink-soft')}
          >
            {o.text}
          </button>
        )
      })}
    </div>
  )
}

// 説明文は常に出さず、i(仕組み)と !(注意)の裏に置く(盤 46 の決まり)。
// 押すと(マウスなら乗せても)吹き出しで重ねて出す。画面の流れに差し込まないので、隣の見出しや並びを押し広げない(2026-11-06 岡本さん)。
// 吹き出しは body に出し、ボタンの下(入らなければ上)に置く。ボタンが画面の右半分なら吹き出しの右端を、左半分なら左端をボタンにそろえる
// (見出しの横の i が多いので、本文の段からはみ出さない)。画面の端から 16px は離す。外を押す・Esc で閉じる
const TIP_GAP = 10
const TIP_EDGE = 16
// 吹き出しの端を、ボタンの端より少し外に出す(矢印が角の丸みにかからないように)
const TIP_ALIGN = 8

export function Tip({ kind = 'info', label, children }: { kind?: 'info' | 'warn'; label: string; children: ReactNode }) {
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const open = pinned || hovered
  const id = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const bubbleRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const button = buttonRef.current
    const bubble = bubbleRef.current
    if (!open || !button || !bubble) return
    const place = () => {
      const r = button.getBoundingClientRect()
      const width = document.documentElement.clientWidth
      const w = bubble.offsetWidth
      const h = bubble.offsetHeight
      const center = r.left + r.width / 2
      const aligned = center > width / 2 ? r.right + TIP_ALIGN - w : r.left - TIP_ALIGN
      const left = Math.min(Math.max(aligned, TIP_EDGE), width - TIP_EDGE - w)
      const below = r.bottom + TIP_GAP + h <= window.innerHeight - TIP_EDGE || r.top - TIP_GAP - h < TIP_EDGE
      bubble.style.left = `${left}px`
      bubble.style.top = `${below ? r.bottom + TIP_GAP : r.top - TIP_GAP - h}px`
      bubble.style.setProperty('--tip-arrow', `${center - left}px`)
      bubble.dataset.side = below ? 'bottom' : 'top'
    }
    place()
    const outside = (e: PointerEvent) => {
      if (!button.contains(e.target as Node) && !bubble.contains(e.target as Node)) {
        setPinned(false)
        setHovered(false)
      }
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setPinned(false)
      setHovered(false)
      button.focus()
    }
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        aria-label={label}
        onClick={() => setPinned((v) => !v)}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHovered(false)}
        className={cx(
          // 見た目は 20px の丸、押せる範囲は 44px
          "relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full before:absolute before:-inset-3 before:content-['']",
          kind === 'warn' ? 'text-coral' : 'text-mist',
        )}
      >
        <LineIcon name={kind === 'warn' ? 'warn' : 'info'} size={20} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <span
          ref={bubbleRef}
          id={id}
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="group fixed left-0 top-0 z-50 block w-max max-w-[min(280px,calc(100vw-32px))] rounded-tool bg-ink px-4 py-3 text-left text-note font-normal leading-[1.8] text-white shadow-[0_8px_24px_rgba(15,39,65,0.22)]"
        >
          <span aria-hidden className="absolute left-[calc(var(--tip-arrow)-5px)] -top-[5px] h-2.5 w-2.5 rotate-45 rounded-[2px] bg-ink group-data-[side=top]:-bottom-[5px] group-data-[side=top]:top-auto" />
          <span className="relative block">{children}</span>
        </span>,
        document.body,
      )}
    </>
  )
}

// 開いて読む行(docs/ui_rules.md「画面の文の量」)。閉じているあいだも見えるのは、名前(title)と、1 行の要点(summary)だけ。
// 並べるときは、線を引いた入れ物(divide-y)に入れる。defaultOpen: 最初から開いて出す
export function Disclosure({ title, summary, mark, defaultOpen = false, children }: { title: ReactNode; summary?: ReactNode; mark?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details open={defaultOpen} className="group">
      <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-2 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-col">
          <span className={cx('flex flex-wrap items-center gap-x-2', summary ? 'text-note text-mist' : 'text-body font-bold')}>{title}{mark}</span>
          {summary && <span className="text-body leading-[1.6] text-pretty">{summary}</span>}
        </span>
        <LineIcon name="down" size={20} className="shrink-0 text-mist group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-4 pb-4">{children}</div>
    </details>
  )
}

// 押したあとに出る枠。出たときに中へフォーカスを移す(押したボタンが消えても、読み上げとキーボードが迷わないように)
export function Opened({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return <div ref={ref} role="group" aria-label={label} tabIndex={-1} className={cx('outline-none', className)}>{children}</div>
}

// ふだん使わない操作をまとめる「…」。画面の題の右に置く。中には Button か ButtonLink の quiet を入れる
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div ref={rootRef} className="relative">
      <button ref={buttonRef} type="button" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} onClick={() => setOpen((v) => !v)} className="-mr-2 inline-flex h-11 w-11 items-center justify-center text-mist">
        <LineIcon name="more" size={24} />
      </button>
      {open && (
        <div id={id} onClick={() => setOpen(false)} className="absolute right-0 top-full z-10 flex w-max max-w-[min(280px,calc(100vw-48px))] flex-col items-start rounded-tool border border-line-strong bg-paper px-4 py-2 shadow-[0_8px_24px_rgba(15,39,65,0.22)] [&>*]:text-left">
          {children}
        </div>
      )}
    </div>
  )
}

// 欄のまとまり(選ぶボタンの並び・チェック欄)の下に出す誤りの文。まとまりの側に aria-invalid と aria-describedby を付ける
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  if (!children) return null
  return <span id={id} className="text-note text-coral">{children}</span>
}

// short: 年齢のように短い値の欄。入力欄だけを狭くし、名前と補足は 1 行に収める
export function TextField({ label, hint, error, short = false, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode; error?: string | null; short?: boolean }) {
  const id = useId()
  return (
    <label htmlFor={id} className={cx('flex flex-col gap-2', className)}>
      <span className={cx('text-body font-bold', spacingOf(label))}>{label}{hint && <span className="ml-2 text-note font-normal tracking-normal text-mist">{hint}</span>}</span>
      <input
        id={id}
        {...rest}
        aria-invalid={error ? true : undefined}
        className={cx('min-h-[48px] rounded-tool border border-field bg-paper px-4 text-lead text-ink outline-none focus:border-night focus:shadow-[inset_0_0_0_1px_var(--color-night)]', short && 'w-[160px]')}
      />
      {error && <span className="text-note text-coral">{error}</span>}
    </label>
  )
}

// compact: 一言そえる欄のように、短く書く前提の欄(低めにする)。hideLabel: すぐ上の題で何を書くかが分かるとき(読み上げには残す)
export function TextArea({ label, error, compact = false, hideLabel = false, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: ReactNode; error?: string | null; compact?: boolean; hideLabel?: boolean }) {
  const id = useId()
  return (
    <label htmlFor={id} className="flex flex-col gap-2">
      <span className={hideLabel ? 'sr-only' : cx('text-body font-bold', spacingOf(label))}>{label}</span>
      <textarea
        id={id}
        {...rest}
        aria-invalid={error ? true : undefined}
        className={cx(compact ? 'min-h-[88px]' : 'min-h-[160px]', 'rounded-tool border border-field bg-paper p-4 text-lead leading-[1.8] text-ink outline-none focus:border-night focus:shadow-[inset_0_0_0_1px_var(--color-night)]')}
      />
      {error && <span className="text-note text-coral">{error}</span>}
    </label>
  )
}

// 同意や申告のチェック欄。行の全体が押せる。errorId: 付け忘れているときに渡す、誤りの文(FieldError)の id
export function CheckRow({ checked, onChange, errorId, children }: { checked: boolean; onChange: (v: boolean) => void; errorId?: string; children: string }) {
  return (
    <label className="flex min-h-[56px] cursor-pointer items-center gap-4 rounded-tool border border-field bg-paper px-4 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={errorId ? true : undefined} aria-describedby={errorId} className="h-6 w-6 shrink-0 accent-night" />
      <span className="text-body leading-[1.6]">{children}</span>
    </label>
  )
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-[52px] w-full items-center justify-between gap-3 text-left disabled:opacity-60"
    >
      <span className="flex flex-col">
        <span className="text-body">{label}</span>
        {description && <span className="text-note text-mist">{description}</span>}
      </span>
      <span className={cx('relative h-[28px] w-[48px] shrink-0 rounded-full transition-colors', checked ? 'bg-night' : 'bg-line-strong')}>
        <span className={cx('absolute top-[4px] h-[20px] w-[20px] rounded-full bg-white transition-all', checked ? 'left-[24px]' : 'left-[4px]')} />
      </span>
    </button>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p role="alert" className="m-0 rounded-tool bg-coral-soft px-4 py-3 text-body text-coral-ink">{children}</p>
}

// 操作が済んだことを、その場の文と読み上げの両方で知らせる欄。何もないあいだも置いておく(読み上げる欄が先に画面にないと、あとから入れた文が読まれないことがある)。
// 開いたときから文があるとき(済んだあとで開き直した)は、読み上げでは知らせない
export function Notified({ children }: { children: ReactNode }) {
  const [late] = useState(!children)
  return <div role={late ? 'status' : undefined} className="empty:sr-only">{children}</div>
}

// 済んだことの 1 行。欄や行が消える操作のあとに、その場所に出す
export function DoneNote({ children }: { children: ReactNode }) {
  return (
    <Notified>
      {children && <p className="m-0 flex items-start gap-2 text-body leading-[1.7] text-leaf-ink"><LineIcon name="check" size={20} className="h-[1.7em] shrink-0" /><span className="min-w-0 wrap-anywhere">{children}</span></p>}
    </Notified>
  )
}

export function Spinner() {
  const t = useTranslations('app.common')
  return (
    <div role="status" className="flex items-center justify-center py-16 text-body text-mist">
      {/* ロゴのしずくの中で、灯がゆっくり明るくなる(#171) */}
      <svg viewBox="0 0 24 24" width="20" height="20" className="mr-2 shrink-0" aria-hidden="true" focusable="false">
        <path d="M12 2.6c-.4 0-.7.2-.9.5C8.7 6.5 5.2 11.2 5.2 14.6c0 4 3 6.9 6.8 6.9s6.8-2.9 6.8-6.9c0-3.4-3.5-8.1-5.9-11.5-.2-.3-.5-.5-.9-.5Z" fill="none" stroke="var(--color-night)" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="12" cy="15.4" r="2.9" fill="var(--color-tomoshibi)" className="tomoshibi-pulse" />
      </svg>
      {t('loading')}
    </div>
  )
}

// 選ぶ欄(<select>)。ラベルを上に出す。hideLabel は、欄の中身だけで意味が分かる絞り込みに使う(読み上げには残す)
export function SelectField({ label, hint, error, hideLabel = false, onNight = false, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode; error?: string | null; hideLabel?: boolean; onNight?: boolean }) {
  return (
    <label className={cx('flex min-w-0 flex-col gap-2', className)}>
      <span className={hideLabel ? 'sr-only' : cx('text-body font-bold', spacingOf(label))}>{label}{hint && <span className="ml-2 text-note font-normal tracking-normal text-mist">{hint}</span>}</span>
      <span className="relative flex">
        <select aria-invalid={error ? true : undefined} {...rest} className={cx('min-h-[48px] w-full appearance-none rounded-tool border pl-4 pr-10 text-lead disabled:text-mist', onNight ? 'border-night-line bg-night text-white' : 'border-field bg-paper text-ink')}>{children}</select>
        <LineIcon name="down" size={20} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
      </span>
      {error && <span className="text-note text-coral">{error}</span>}
    </label>
  )
}
