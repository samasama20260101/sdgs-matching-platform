'use client'

// 解決に関わった困りごとの一覧。困りごとを押すと開き(同時に 1 つ)、相談 1 件ずつの行が出る。行から、その 1 件の紙を開ける
import { useState, type MouseEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { getPathname } from '@/i18n/navigation'
import { WORLD_COUNTS } from '@/lib/constants/worldCounts.generated'
import type { Light, LightGroup } from '@/lib/domain/lights'
import { formatPeople, sourceKey } from '@/lib/domain/people'
import { formatNewsDate } from '@/lib/news/format'
import { Phrases } from '@/components/app/Phrases'
import { cx, RowArrow } from '@/components/app/ui'
import { useProblemLabel } from './RecordLetter'

// 困りごとを出さない組(code が null)の名前
export const REST = 'rest'
export const groupId = (g: LightGroup): string => g.code ?? REST
// 1 件を開いた URL。番号は画面の中だけのもの(lights.ts の key)
export const lightHref = (key: string): string => `/support/contributions/lights/${key}`
// 開いてすぐに出す行の数
const FIRST_ROWS = 3

export type ListActions = {
  select: (id: string) => void
  open: (light: Light, from: HTMLElement) => void
  // マウスを重ねたとき・焦点が当たったとき。null は離れたとき
  hoverLight: (light: Light | null) => void
  hoverGroup: (id: string | null) => void
}

function World({ code }: { code: string }) {
  const t = useTranslations('support.contrib')
  const locale = useLocale()
  const world = WORLD_COUNTS[code]
  if (!world) return null
  // 出典の文の「人数」が、点の 100 万人でなく世界の人数を指すように、点の文より前に置く
  const source = sourceKey(world.source)
  return (
    <div className="flex flex-col gap-1 pb-2">
      <p className="m-0 text-body leading-[1.6]"><Phrases text={t('world', { people: formatPeople(world.value, locale), year: world.year })} /></p>
      <p className="m-0 text-note leading-[1.7] text-pretty text-mist [word-break:auto-phrase]">{source && <span className="inline-block">{t(world.method === 'count' ? 'basis.counted' : 'basis.derived', { source: t(`sources.${source}`) })}</span>} {t('dot')}</p>
    </div>
  )
}

function LightRow({ light, current, active, actions }: { light: Light; current: boolean; active: boolean; actions: ListActions }) {
  const t = useTranslations('support.contrib')
  const locale = useLocale()
  const date = formatNewsDate(light.at, locale)
  const open = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    actions.open(light, e.currentTarget)
  }
  return (
    <li className="border-t border-line">
      <a
        href={getPathname({ href: lightHref(light.key), locale })}
        aria-label={t(light.thanked ? 'resolvedThanked' : 'resolvedOn', { date })}
        aria-current={current ? 'true' : undefined}
        onClick={open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && actions.hoverLight(light)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && actions.hoverLight(null)}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && actions.hoverLight(light)}
        onBlur={() => actions.hoverLight(null)}
        className={cx('-mx-3 flex min-h-[48px] items-center gap-3 rounded-[6px] px-3 text-body text-ink no-underline', active || current ? 'bg-kinari' : 'hover:bg-kinari')}
      >
        <span aria-hidden className={cx('h-[14px] w-[14px] shrink-0 rounded-full border-[1.5px] border-night', light.thanked ? 'bg-tomoshibi' : 'bg-leaf-soft')} />
        <span className="flex-1">{t('resolvedOn', { date })}</span>
        <RowArrow />
      </a>
    </li>
  )
}

function Group({ group, open, openedKey, spotKey, actions }: { group: LightGroup; open: boolean; openedKey: string | null; spotKey: string | null; actions: ListActions }) {
  const t = useTranslations('support.contrib')
  const locale = useLocale()
  const label = useProblemLabel()
  const [all, setAll] = useState(false)
  const id = groupId(group)
  const name = <span className="min-w-0 text-body font-bold leading-[1.6] text-pretty [word-break:auto-phrase]">{group.code ? label(group.code) : t('plain', { count: group.count })}</span>
  const count = <span className="shrink-0 whitespace-nowrap text-head font-light tabular-nums">{t('perIndicator', { count: group.count.toLocaleString(locale) })}</span>
  const row = 'flex min-h-[64px] w-full items-center justify-between gap-4 py-3 text-left text-ink'
  // 全部伏せる相談だけの組は、出せる日付がないので開かない
  if (group.lights.length === 0) return <li className={row}>{name}{count}</li>
  // 開いている 1 件が 4 行目からにあるときも、その行を見せる
  const shown = all || group.lights.findIndex((l) => l.key === openedKey) >= FIRST_ROWS ? group.lights : group.lights.slice(0, FIRST_ROWS)
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `lights-${id}` : undefined}
        onClick={() => actions.select(id)}
        onPointerEnter={(e) => e.pointerType === 'mouse' && actions.hoverGroup(id)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && actions.hoverGroup(null)}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && actions.hoverGroup(id)}
        onBlur={() => actions.hoverGroup(null)}
        className={row}
      >
        {name}{count}
      </button>
      {open && (
        <div id={`lights-${id}`} className="pb-2">
          {group.code && <World code={group.code} />}
          <ul className="m-0 list-none p-0">
            {shown.map((l) => <LightRow key={l.key} light={l} current={l.key === openedKey} active={l.key === spotKey} actions={actions} />)}
            {shown.length < group.lights.length && (
              <li className="border-t border-line">
                <button type="button" onClick={() => setAll(true)} className="min-h-[48px] text-left text-body text-night underline underline-offset-4">{t('more', { count: group.lights.length - shown.length })}</button>
              </li>
            )}
          </ul>
        </div>
      )}
    </li>
  )
}

export function LightList({ groups, selected, openedKey, spotKey, actions }: { groups: LightGroup[]; selected: string | null; openedKey: string | null; spotKey: string | null; actions: ListActions }) {
  const t = useTranslations('support.contrib')
  return (
    <section>
      <h2 className="m-0 pb-1 pt-5 text-lead font-bold leading-[1.6] desk:pt-6">{t('problems')}</h2>
      <ul className="m-0 list-none divide-y divide-line border-b border-line p-0">
        {groups.map((g) => <Group key={groupId(g)} group={g} open={selected === groupId(g)} openedKey={openedKey} spotKey={spotKey} actions={actions} />)}
      </ul>
    </section>
  )
}
