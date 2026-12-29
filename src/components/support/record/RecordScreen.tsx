'use client'

// わたしの社会貢献。解決に関わった相談 1 件が、地球の灯り 1 つになる。
//   - まだ見せていない解決と「ありがとう」があれば、開いたときに 1 度だけ見せる(RecordArrival。そのときだけ読み込む)
//   - 灯りか一覧の行を押すと、その 1 件の紙が開く。パソコンの幅では地球の横、それより狭いと次の画面。どちらも URL が変わり、戻るボタンで閉じる
//   - 見せてよい中身は API が決める(src/lib/domain/lights.ts)。ここで隠すものはない
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent, type MouseEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { fetchContributions, fetchRecordState, markArrivalSeen, type ContributionsPayload } from '@/lib/client/contributions'
import { Globe } from '@/lib/client/globe'
import { prefersReducedMotion } from '@/lib/client/ticker'
import { useDesk } from '@/lib/client/useDesk'
import { useLoad } from '@/lib/client/useLoad'
import { getPathname, usePathname } from '@/i18n/navigation'
import { WORLD_COUNTS } from '@/lib/constants/worldCounts.generated'
import { arrivalOf } from '@/lib/domain/arrival'
import { globeLayout, openedLayout, turns, turnTo } from '@/lib/domain/globe'
import { groupLights, type Light } from '@/lib/domain/lights'
import { formatNewsDate } from '@/lib/news/format'
import { LineIcon } from '@/components/app/LineIcon'
import { Phrases, plainText } from '@/components/app/Phrases'
import { cx, ErrorNote, Rows, Tip } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { PublicationRow } from '@/components/support/RecordPublication'
import { GlobeCanvas, TurnButtons } from './GlobeCanvas'
import { groupId, lightHref, LightList, REST, type ListActions } from './LightList'
import type { RecordArrival } from './RecordArrival'
import { LetterCard, useProblemLabel, WorldLinks } from './RecordLetter'
import { RecordRest } from './RecordRest'

const LIST = '/support/contributions'
const keyIn = (pathname: string): string | null => /\/contributions\/lights\/([^/]+)$/.exec(pathname)?.[1] ?? null
// 動きの層(RecordArrival の STAGE と同じ場所)。読み込むあいだ、下の記録を先に見せない
const COVER = 'fixed inset-x-0 bottom-[calc(57px+env(safe-area-inset-bottom))] top-14 z-10 bg-lamp-faint desk:bottom-0 desk:top-16'
// 横に開くとき、灯りを手紙の側へ少し寄せる角度
const LEAN = 0.25
// 裏側の灯りを手前に出すまでの間。一覧の上をマウスが通り過ぎるだけのときは回さない
const FACE_DELAY = 120

type Payload = { data: ContributionsPayload; publication: { data: Awaited<ReturnType<typeof fetchRecordState>> | null; error: unknown } }

export function RecordScreen() {
  const t = useTranslations('support.contrib')
  const { data, error } = useLoad(fetchContributions)
  const publication = useLoad(fetchRecordState)
  // 記録を読めなかったときも、公開は止められるようにする
  if (!data) return error ? <><ErrorNote>{t('loadFailed')}</ErrorNote><Rows><PublicationRow state={publication} helped={false} /></Rows></> : null
  return <Record data={data} publication={publication} />
}

function Record({ data, publication }: Payload) {
  const t = useTranslations('support.contrib')
  const locale = useLocale()
  const desk = useDesk()
  const label = useProblemLabel()
  const lights = data.lights
  const groups = useMemo(() => groupLights(lights), [lights])
  const [globe] = useState(() => new Globe())

  // ---- 開いている 1 件(URL が正本)
  const openKey = keyIn(usePathname())
  const openIndex = lights.findIndex((l) => l.key === openKey)
  const openLight: Light | undefined = lights[openIndex]
  const pushed = useRef(false)
  const returnTo = useRef<HTMLElement | null>(null)
  const scrolled = useRef(0)

  // ---- 届いたとき
  const [openedByUrl] = useState(openIndex >= 0)
  const arrival = useMemo(() => (openedByUrl ? null : arrivalOf(lights, data.unseen)), [openedByUrl, lights, data.unseen])
  const [ended, setEnded] = useState(false)
  const [landed, setLanded] = useState(false)
  const [Arrival, setArrival] = useState<ComponentType<Parameters<typeof RecordArrival>[0]> | null>(null)
  // 動きを減らす設定で、「ありがとう」のない解決だけのときは、初めから記録の画面を出す
  const [still] = useState(prefersReducedMotion)
  const arriving = arrival !== null && !ended && !(still && arrival.letters.length === 0)
  const sent = useRef(false)
  const markSeen = useCallback(() => {
    if (sent.current || data.unseen.until === null) return
    sent.current = true
    void markArrivalSeen(data.unseen.until)
  }, [data.unseen.until])
  const toTitle = useRef(false)
  const onEnd = useCallback((moveFocus: boolean) => {
    toTitle.current = moveFocus
    setEnded(true)
  }, [])
  const onLand = useCallback(() => setLanded(true), [])
  useEffect(() => {
    if (!arriving) return
    let alive = true
    // 読み込めなかったときは、記録の画面をそのまま出す(印は進めないので、次に開いたときに見せる)
    import('./RecordArrival').then((m) => { if (alive) setArrival(() => m.RecordArrival) }, () => { if (alive) setEnded(true) })
    return () => { alive = false }
  }, [arriving])
  useEffect(() => {
    if (arrival && !arriving && !ended) markSeen()
  }, [arrival, arriving, ended, markSeen])
  useEffect(() => {
    if (ended && toTitle.current) titleRef.current?.focus({ preventScroll: true })
  }, [ended])

  // ---- 選んでいる困りごとと、重ねている灯り
  const flyTo = arrival ? lights[arrival.target] : undefined
  const front = flyTo ? lights.indexOf(flyTo) : openIndex >= 0 ? openIndex : lights.length - 1
  // 伏せる 1 件のときは、どの困りごとも開かない(開くと、その相談の困りごとに見える)
  const firstGroup = (light: Light | undefined) => (light ? (light.withheld ? null : light.codes[0] ?? REST) : groups[0] ? groupId(groups[0]) : null)
  const [selected, setSelected] = useState<string | null>(() => firstGroup(openLight ?? flyTo))
  const [spot, setSpot] = useState(-1)
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null)
  const members = useCallback((id: string | null) => {
    const keys = new Set(groups.find((g) => groupId(g) === id)?.lights.map((l) => l.key))
    return new Set(lights.flatMap((l, i) => (keys.has(l.key) ? [i] : [])))
  }, [groups, lights])

  const titleRef = useRef<HTMLHeadingElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const growthRef = useRef<HTMLSpanElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const globeRef = useRef<HTMLDivElement>(null)
  const tagRef = useRef<HTMLDivElement>(null)
  const letterRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)

  const beside = desk && openIndex >= 0
  const empty = lights.length === 0
  const layout = useCallback((w: number, h: number) => {
    if (desk) return empty ? globeLayout('deskEmpty', w, h) : beside ? openedLayout(w, h).globe : globeLayout('desk', w, h)
    return globeLayout(!empty && window.matchMedia('(min-width: 48rem)').matches ? 'tablet' : 'phone', w, h, empty)
  }, [desk, beside, empty])

  // 灯りを渡す。動きのあいだは、動きの側が毎コマ描く
  useEffect(() => {
    globe.setLights(lights.map((l) => l.thanked), front)
    globe.redraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 正面に出すのは、初めの 1 度だけ
  }, [globe, lights])
  useEffect(() => {
    globe.select(members(selected), WORLD_COUNTS[selected ?? '']?.value ?? 0)
    globe.point(spot, beside ? openIndex : -1, hoveredGroup === null ? null : members(hoveredGroup))
    globe.redraw()
  }, [globe, members, selected, spot, beside, openIndex, hoveredGroup])

  // 重ねている灯りの横に、困りごとと日付の札を出す
  useEffect(() => {
    globe.whenDrawn(() => {
      const tag = tagRef.current
      const box = globeRef.current
      if (!tag || !box) return
      const at = globe.where(spot)
      const shown = spot >= 0 && !(beside && spot === openIndex) && at.front
      tag.style.visibility = shown ? 'visible' : 'hidden'
      if (!shown) return
      const edge = beside ? openedLayout(box.clientWidth, box.clientHeight).left - 12 : box.clientWidth - 16
      const x = at.x + 28 + tag.offsetWidth < edge ? at.x + 28 : Math.max(8, at.x - 28 - tag.offsetWidth)
      tag.style.transform = `translate(${x}px, ${Math.max(8, at.y - tag.offsetHeight / 2)}px)`
    })
    globe.redraw()
    return () => globe.whenDrawn(null)
  }, [globe, spot, beside, openIndex])

  // 横に開く・閉じる。地球が寄り終わったら、手紙を出して線で結ぶ
  const placed = useRef<number | null>(null)
  useEffect(() => {
    const box = globeRef.current
    if (!desk || !box) {
      placed.current = null
      globe.connect(null)
      return
    }
    const show = () => {
      const letter = letterRef.current
      if (!letter) return
      letter.dataset.ready = ''
      globe.connect(() => {
        const [from, card] = [box.getBoundingClientRect(), (letter.querySelector('[data-letter]') ?? letter).getBoundingClientRect()]
        return { x: card.left - from.left, top: card.top - from.top + 24, bottom: card.bottom - from.top - 24 }
      })
      globe.redraw()
    }
    const before = placed.current
    placed.current = openIndex
    if (before === openIndex) return
    if (before === null) return show()
    globe.connect(null)
    const turn = openIndex >= 0 && turns(lights.length) ? turnTo(openIndex, lights.length) + LEAN : globe.angle
    globe.move(layout(box.clientWidth, box.clientHeight), turn, () => {
      show()
      letterRef.current?.focus({ preventScroll: true })
    })
  }, [globe, desk, openIndex, layout, lights.length])

  // 開いたら紙へ、閉じたら開く前の行か地球へ、焦点を戻す。狭い幅では、一覧の見ていた位置にも戻す
  const lastKey = useRef(openKey)
  useLayoutEffect(() => {
    const before = lastKey.current
    lastKey.current = openKey
    if (before === openKey) return
    if (openKey !== null) {
      if (!desk) {
        window.scrollTo(0, 0)
        pageRef.current?.focus({ preventScroll: true })
      }
      return
    }
    if (!desk) window.scrollTo(0, scrolled.current)
    const row = listRef.current?.querySelector<HTMLElement>(`a[href$="${lightHref(before ?? '')}"]`)
    ;(returnTo.current?.isConnected ? returnTo.current : row ?? titleRef.current)?.focus({ preventScroll: true })
    returnTo.current = null
  }, [openKey, desk])

  const go = (href: string, how: 'pushState' | 'replaceState') => window.history[how](null, '', getPathname({ href, locale }))
  const open = (index: number, from: HTMLElement | null) => {
    const light = lights[index]
    returnTo.current = from
    if (!light.withheld) setSelected((s) => (s !== null && light.codes.includes(s) ? s : light.codes[0] ?? REST))
    setSpot(-1)
    setHoveredGroup(null)
    if (openIndex >= 0) return go(lightHref(light.key), 'replaceState')
    scrolled.current = window.scrollY
    pushed.current = true
    go(lightHref(light.key), 'pushState')
  }
  const close = () => {
    if (pushed.current) {
      pushed.current = false
      window.history.back()
    } else go(LIST, 'replaceState')
  }

  // ---- 重ねる・選ぶ
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(waiting.current), [])
  // 裏側にある灯りは、地球を回して手前に出す。1 件を開いているあいだは回さない
  const face = (index: number, delay: number) => {
    clearTimeout(waiting.current)
    if (index < 0 || beside || !desk || globe.where(index).front) return
    waiting.current = setTimeout(() => globe.face(index), delay)
  }
  const point = (index: number, delay = FACE_DELAY) => {
    setSpot(index)
    face(index, delay)
  }
  const actions: ListActions = {
    select: (id) => {
      const next = selected === id ? null : id
      setSelected(next)
      if (beside) return close()
      const newest = Math.max(-1, ...members(next))
      if (newest < 0) return
      globe.select(members(next), WORLD_COUNTS[next ?? '']?.value ?? 0)
      globe.sweep(newest)
    },
    open: (light, from) => open(lights.indexOf(light), from),
    hoverLight: (light) => { if (desk) point(light ? lights.indexOf(light) : -1) },
    hoverGroup: (id) => { if (desk) setHoveredGroup(id) },
  }
  const nameOf = (light: Light) => (light.codes.length > 0 ? light.codes.map(label).join(' / ') : t(light.withheld && light.thanked ? 'plainThanked' : 'plain'))
  const optionName = (light: Light) => (light.withheld || !light.at ? nameOf(light) : `${nameOf(light)}, ${t(light.thanked ? 'resolvedThanked' : 'resolvedOn', { date: formatNewsDate(light.at, locale) })}`)
  // 地球は、キーボードでは 1 つの停まり。左右で灯りを 1 つずつ(新しい順)選ぶ
  const last = useRef(-1)
  const onGlobeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = lights.length
    let next = spot
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = spot < 0 ? n - 1 : (spot - 1 + n) % n
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = spot < 0 ? n - 1 : (spot + 1) % n
    else if (e.key === 'Home') next = n - 1
    else if (e.key === 'End') next = 0
    else if ((e.key === 'Enter' || e.key === ' ') && spot >= 0) {
      e.preventDefault()
      return open(spot, e.currentTarget)
    } else return
    e.preventDefault()
    last.current = next
    point(next, 0)
  }

  const { month } = data.summary.growth
  const count = arriving && !landed ? lights.length - (arrival?.fresh.length ?? 0) : lights.length
  const letterPage = openLight !== undefined && !desk
  const rows = data.helped > 0 || data.summary.thanks > 0 || data.certificate !== null || Boolean(publication.data?.token) || Boolean(publication.error)
  const said = !arrival ? '' : arrival.fresh.length === 0 ? t('arrival.late') : t(arrival.letters.length > 0 ? 'arrival.sayThanked' : 'arrival.resolved')
  const turnable = turns(lights.length)
  const tag = lights[spot]

  const canvas = <GlobeCanvas globe={globe} layout={layout} turnable={turnable} onTap={(i) => open(i, desk ? globeRef.current : null)} onHover={desk ? setSpot : undefined} />
  const globeBox = 'absolute inset-0 outline-none focus-visible:outline-3 focus-visible:-outline-offset-6 focus-visible:outline-lamp'

  return (
    <div className="app-full" onKeyDown={(e) => { if (e.key === 'Escape' && openLight) close() }}>
      <Said text={plainText(said)} />
      <div
        inert={arriving}
        hidden={letterPage}
        className={cx(
          'relative desk:h-[calc(100dvh-4rem)] desk:min-h-[480px]',
          (!empty || rows) && 'desk:grid desk:grid-cols-[minmax(0,1fr)_clamp(420px,36vw,520px)]',
          empty && !rows && '-mb-28 flex min-h-[calc(100dvh-3.5rem)] flex-col bg-night-deep pb-20 desk:mb-0 desk:block desk:pb-0',
          arriving && 'min-h-[calc(100dvh-3.5rem)] overflow-clip bg-night-deep',
        )}
      >
        <section aria-labelledby="record-title" className={cx('relative overflow-hidden bg-night-deep pb-1 text-white desk:h-full', empty ? 'flex flex-1 flex-col desk:block' : 'md:h-[520px] md:pb-0')}>
          {/* 地球は面いっぱいに置くので、文字の下も押せるようにする(i のボタンだけは文字の側で受ける) */}
          <div ref={topRef} className={cx('pointer-events-none relative z-[1] flex flex-col gap-3 px-6 pt-4 [&_button]:pointer-events-auto desk:absolute desk:left-8 desk:top-6 desk:px-0 desk:pt-0', empty ? 'desk:w-[440px]' : 'md:absolute md:left-[max(24px,calc(50%-320px))] md:top-6 md:w-[200px] md:px-0 md:pt-0 desk:w-[280px]')}>
            <div className="flex items-center gap-2 [&>button]:text-white">
              <h1 id="record-title" ref={titleRef} tabIndex={-1} className="m-0 text-body font-bold leading-[1.6] outline-none">{t('title')}</h1>
              <Tip label={t('guide.label')}>
                {!empty && <><span className="block">{t('guide.yellow')}</span><span className="block">{t('guide.white')}</span></>}
                <span className="block">{t('guide.place')}</span>
              </Tip>
            </div>
            {!empty && (
              <div className="flex flex-col gap-2 md:gap-3">
                <span className="text-body leading-[1.6]"><Phrases text={t('mLabel')} /></span>
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 md:flex-col md:items-start md:gap-3">
                  <span className="text-hero font-light leading-none tabular-nums">{count.toLocaleString(locale)}{t('unit') && <span className="ml-1 text-body font-normal">{t('unit')}</span>}</span>
                  {month > 0 && <span ref={growthRef} className="text-body leading-[1.5] text-on-night">{t('growth', { count: month })}</span>}
                </div>
              </div>
            )}
          </div>
          {empty ? (
            <>
              <div className="relative z-[1] px-6 pt-4 desk:absolute desk:inset-y-0 desk:left-24 desk:flex desk:w-[min(460px,40%)] desk:flex-col desk:items-start desk:justify-center desk:gap-8 desk:px-0 desk:pt-0">
                <p className="m-0 text-head font-bold leading-[1.6] text-pretty desk:text-title"><Phrases text={t('empty')} /></p>
                <div className="hidden desk:block"><ButtonLink href="/support/find" variant="light" className="min-w-[200px]">{t('find')}</ButtonLink></div>
              </div>
              <div ref={globeRef} role="img" aria-label={t('globe.label', { count: 0 })} className="relative h-[350px] desk:absolute desk:inset-0 desk:h-auto">{canvas}</div>
              <div className="mt-auto flex px-6 pb-6 pt-6 desk:hidden"><ButtonLink href="/support/find" variant="light" className="flex-1">{t('find')}</ButtonLink></div>
            </>
          ) : (
            <div className="relative h-[calc(min(292px,100vw-94px)+24px)] md:absolute md:inset-0 md:h-auto">
              {desk ? (
                <div
                  ref={globeRef}
                  role="listbox"
                  tabIndex={0}
                  aria-label={t('globe.list')}
                  aria-activedescendant={tag ? `light-${tag.key}` : undefined}
                  className={globeBox}
                  onKeyDown={onGlobeKey}
                  onFocus={(e) => {
                    if (spot < 0 && e.currentTarget.matches(':focus-visible')) point(openIndex >= 0 ? openIndex : last.current >= 0 ? last.current : lights.length - 1, 0)
                  }}
                  onBlur={() => setSpot(-1)}
                >
                  {canvas}
                  {lights.map((l, i) => <div key={l.key} id={`light-${l.key}`} role="option" aria-selected={i === openIndex} className="sr-only">{optionName(l)}</div>)}
                </div>
              ) : <div ref={globeRef} role="img" aria-label={t('globe.label', { count: lights.length })} className="absolute inset-0">{canvas}</div>}
              {turnable && <TurnButtons globe={globe} />}
              <div ref={tagRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0 z-[2] hidden max-w-[260px] rounded-tool bg-paper px-3 py-2 text-body leading-[1.6] text-ink desk:block">
                {tag && <><span className="block font-bold">{nameOf(tag)}</span>{tag.at && <span className="block text-note text-mist">{t('resolvedOn', { date: formatNewsDate(tag.at, locale) })}</span>}</>}
              </div>
              {beside && openLight && (
                <div key={openLight.key} ref={letterRef} role="region" aria-label={nameOf(openLight)} tabIndex={-1} className="absolute inset-y-0 right-8 z-[3] flex w-[min(400px,44%)] flex-col overflow-y-auto opacity-0 outline-none transition-opacity duration-200 data-[ready]:opacity-100 motion-reduce:transition-none">
                  <div className="my-auto flex flex-col gap-2 py-6">
                    <div data-letter="">
                      <LetterCard light={openLight} title="h2" close={<button type="button" aria-label={t('close')} onClick={close} className="absolute left-3 top-3 flex h-11 w-11 items-center justify-center text-ink"><LineIcon name="close" size={22} /></button>} />
                    </div>
                    <WorldLinks light={openLight} className="border-t-0" />
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        {(!empty || rows) && (
          <div ref={listRef} className="bg-paper text-ink desk:min-h-0 desk:overflow-y-auto">
            <div className="mx-auto max-w-[640px] px-6 pb-8 min-[688px]:px-0 desk:max-w-none desk:px-10">
              {!empty && <LightList groups={groups} selected={selected} openedKey={openLight?.key ?? null} spotKey={tag?.key ?? null} actions={actions} />}
              <RecordRest data={data} publication={publication} />
            </div>
          </div>
        )}
      </div>
      {letterPage && (
        <div ref={pageRef} tabIndex={-1} className="-mb-28 min-h-[calc(100dvh-3.5rem)] bg-night-deep pb-28 pt-2 text-white outline-none">
          <div className="mx-auto flex max-w-[640px] flex-col gap-2 px-6 min-[688px]:px-0">
            <a href={getPathname({ href: LIST, locale })} onClick={(e: MouseEvent) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); close() } }} className="-ml-1 inline-flex min-h-[44px] items-center gap-1 self-start text-body text-white no-underline"><LineIcon name="back" size={20} />{t('title')}</a>
            <LetterCard light={openLight} title="h1" />
            <WorldLinks light={openLight} className="mt-4" />
          </div>
        </div>
      )}
      {arriving && (Arrival && arrival
        ? <Arrival arrival={arrival} globe={globe} record={{ canvas: globeRef, top: topRef, growth: growthRef, list: listRef }} onSeen={markSeen} onLand={onLand} onEnd={onEnd} />
        : <div aria-hidden="true" className={COVER} />)}
    </div>
  )
}

// 届いたことを、1 度だけ読み上げる。読み上げる欄は、文より先に画面にないと読まれないので、文はあとから入れる
function Said({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element || !text) return
    const id = setTimeout(() => { element.textContent = text }, 100)
    return () => clearTimeout(id)
  }, [text])
  return <p ref={ref} role="status" className="sr-only" />
}
