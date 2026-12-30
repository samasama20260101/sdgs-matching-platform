'use client'

// 手伝いの募集(#242)の画面で使う部品。日時や場所の出し方・募集の項目・「探す」の一覧。
// 募集する団体の側(募集を出す・応募した人)は recruitTeam.tsx
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { readUpTo, useFindQuery, useScrollBack } from '@/lib/client/findList'
import { Button, Chip, ErrorNote, Facts, Heading, Lead, Rows, Spinner } from '@/components/app/ui'
import { Check } from '@/components/support/formParts'
import { FacePicker, useFace } from '@/components/support/useFace'
import { todayInTokyo } from '@/lib/domain/age'
import { parseAreaKey } from '@/lib/domain/supportAreas'
import type { RecruitmentItem, RegionName, SharedCopy } from '@/lib/server/recruitments'

type When = Pick<RecruitmentItem, 'dateKind' | 'heldOn' | 'startsAt' | 'endsAt'>

// 「1月23日(土)」。どの年か迷うくらい離れた日(300 日より先か前)だけ、年も書く
export function useDayText(): (day: string) => string {
  const locale = useLocale()
  return (day) => {
    const far = Math.abs(Date.parse(day) - Date.parse(todayInTokyo())) > 300 * 86_400_000
    return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC', ...(far && { year: 'numeric' }) }).format(new Date(`${day}T00:00:00Z`))
  }
}

export function useWhenText(): (r: When) => string {
  const t = useTranslations('support.recruit')
  const dayText = useDayText()
  return (r) => r.dateKind === 'UNTIL' ? t('until', { date: dayText(r.heldOn) }) : t('dayTime', { date: dayText(r.heldOn), from: r.startsAt ?? '', to: r.endsAt ?? '' })
}

export function useRegionText(): (region: RegionName | null) => string | null {
  const locale = useLocale()
  return (region) => region && (locale === 'ja' ? region.local : region.en ?? region.local)
}

// 支え手の登録の地域。都道府県がなければ(外国など)国の名前
export function useHomeRegionText(): (home: { country: string; name: RegionName | null }) => string {
  const locale = useLocale()
  const regionText = useRegionText()
  return (home) => regionText(home.name) ?? new Intl.DisplayNames(locale, { type: 'region' }).of(home.country) ?? home.country
}

export function useSkillText(): (areas: readonly string[]) => string {
  const t = useTranslations('sdgs')
  const tList = useTranslations('support.recruit')
  // 会社と地域で名前が同じ社会課題は、1 回だけ書く
  return (areas) => [...new Set(areas.flatMap((key) => { const a = parseAreaKey(key); return a ? [t(`area.${a.subject}.${a.goal}`)] : [] }))].join(tList('comma'))
}

// 名前と値の並び。値が空の行は出さない
export function FactTable({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="m-0 border-t border-line text-body leading-[1.7]">
      {rows.filter(([, v]) => v !== null && v !== '' && v !== false).map(([name, value]) => (
        <div key={name} className="grid grid-cols-[7.5em_minmax(0,1fr)] gap-x-4 border-b border-line py-2">
          <dt className="text-mist">{name}</dt>
          <dd className="m-0 whitespace-pre-wrap wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// 募集の中身。people を false にすると、あと何人かを書かない(自分の応募の画面)
export function RecruitmentFacts({ r, people = true }: { r: Omit<RecruitmentItem, 'taken'> & { taken?: number }; people?: boolean }) {
  const t = useTranslations('support.recruit')
  const [whenText, dayText, regionText] = [useWhenText(), useDayText(), useRegionText()]
  const left = r.capacity - (r.taken ?? 0)
  return (
    <>
      <FactTable rows={[
        [t('field.when'), whenText(r)],
        [t('field.place'), [[regionText(r.regionName), r.place].filter(Boolean).join(' '), r.remoteOk && t('remote')].filter(Boolean).join('\n')],
        [t('field.capacity'), people && left > 0 ? t('peopleLeft', { capacity: r.capacity, count: left }) : t('people', { count: r.capacity })],
        [t('field.applyBy'), dayText(r.applyBy)],
        [t('field.payment'), r.payment ?? t('noPayment')],
        [t('field.insurance'), t(`insurance.${r.insurance}`)],
      ]} />
      <p className="m-0 whitespace-pre-wrap wrap-anywhere text-body leading-[1.8]">{r.body}</p>
    </>
  )
}

type Found = RecruitmentItem & { match: boolean }
type Page = { total: number; nextOffset: number | null; items: Found[] }

// 読むあいだに締め切られた募集があると、位置がずれて同じ募集がまた来ることがある
const joinFound = (before: Page, next: Page): Page => ({ ...next, items: [...before.items, ...next.items.filter((r) => !before.items.some((x) => x.id === r.id))] })

function FoundRow({ r }: { r: Found }) {
  const t = useTranslations('support.recruit')
  const [whenText, dayText, regionText] = [useWhenText(), useDayText(), useRegionText()]
  return (
    <li>
      <Link href={`/support/recruitments/${r.id}`} className="flex flex-col gap-1 py-4 text-ink no-underline hover:bg-kinari">
        <span className="wrap-anywhere text-lead font-bold leading-[1.6]">{r.title}</span>
        <span className="text-body">{whenText(r)}</span>
        <Facts>
          <span>{r.organizationName}</span>
          {r.regionName && <span>{regionText(r.regionName)}</span>}
          {r.remoteOk && <span>{t('remote')}</span>}
          <span>{t('left', { count: r.capacity - r.taken })}</span>
          <span>{t('closesOn', { date: dayText(r.applyBy) })}</span>
        </Facts>
        {r.match && <Chip color="leaf">{t('match')}</Chip>}
      </Link>
    </li>
  )
}

// 「探す」の、手伝いの募集。相談の一覧と同じ左右の段で、絞り込みは活動地域だけ
export function FindRecruitments({ tabs }: { tabs: ReactNode }) {
  const t = useTranslations('support.recruit')
  const tFind = useTranslations('support.find')
  const { options, current, choose } = useFace()
  const { query: { localOnly, shown }, change } = useFindQuery([])
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const rememberScroll = useScrollBack(page !== null)
  // 続きを読んでいるあいだに絞り込みを変えたら、届いた続きを捨てる
  const latest = useRef(0)
  const read = useCallback((offset: number) => apiFetch<Page>(`/api/support/recruitments?offset=${offset}${localOnly ? '&local=1' : ''}`), [localOnly])
  useEffect(() => {
    let alive = true
    latest.current++
    // 募集を開いて戻ったときは、開いてあった件数まで読む
    readUpTo(read, shown, joinFound).then((d) => { if (alive) { setPage(d); setError(null) } }, () => { if (alive) setError(t('loadFailed')) })
    return () => { alive = false }
    // shown は「もっと見る」で変わる。足すだけで済むので、読み直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, t])
  const more = async (offset: number) => {
    const list = latest.current
    setBusy(true)
    try {
      const d = await read(offset)
      if (list !== latest.current) return
      setPage((prev) => prev && joinFound(prev, d))
      change({ shown: d.nextOffset ?? d.total })
    } catch {
      setError(t('loadFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="app-full grid grid-cols-1 desk:min-h-[calc(100dvh-64px)] desk:grid-cols-[296px_minmax(0,1fr)]">
      <aside aria-label={tFind('filters')} className="flex flex-col gap-4 bg-kinari px-6 py-4 max-[22.5rem]:px-4 desk:gap-6 desk:border-r desk:border-line desk:p-8">
        <Heading size={2}>{t('findTitle')}</Heading>
        {tabs}
        <FacePicker options={options} current={current} onChoose={choose} />
        <Check checked={localOnly} onChange={(v) => change({ localOnly: v })}>{tFind('localShort')}</Check>
      </aside>
      <div onClickCapture={rememberScroll} className="flex min-w-0 flex-col gap-4 px-6 py-6 max-[22.5rem]:px-4 desk:px-8">
        <ErrorNote>{error}</ErrorNote>
        {!page && !error && <Spinner />}
        {page && page.items.length === 0 && <Lead>{t('none')}</Lead>}
        {page && page.items.length > 0 && (
          <>
            <span className="text-note text-mist">{t('count', { count: page.total })}</span>
            <Rows>{page.items.map((r) => <FoundRow key={r.id} r={r} />)}</Rows>
          </>
        )}
        {page && page.nextOffset !== null && <Button variant="outline" disabled={busy} onClick={() => void more(page.nextOffset!)} className="self-start">{busy ? tFind('loadingMore') : tFind('loadMore')}</Button>}
      </div>
    </div>
  )
}

// 応募で団体に渡した写しのうち、本人が選んだ項目(名前と顔写真のほか)。選ばなかった項目は出さない
export function useCopyRows(): (copy: Omit<SharedCopy, 'name'>) => (readonly [string, ReactNode])[] {
  const t = useTranslations('support.recruit')
  const [regionText, skillText] = [useHomeRegionText(), useSkillText()]
  return (copy) => [
    [t('shared.skills'), copy.skillAreas && skillText(copy.skillAreas)],
    [t('shared.region'), copy.region && regionText(copy.region)],
    [t('shared.remote'), copy.remoteOk === null ? null : copy.remoteOk ? t('shared.can') : t('shared.cannot')],
    [t('shared.note'), copy.note],
  ]
}
