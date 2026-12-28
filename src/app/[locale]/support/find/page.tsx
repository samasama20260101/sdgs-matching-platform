'use client'

// 支える｜相談をさがす(盤 22、#219)。いちばん合う相談を紺の面に大きく出し、残りを一覧に並べる。
// 絞り込みは、パソコンの幅では左の段に開いたまま置き、スマホではボタンの中に畳む。
// 最初から全国の相談を出し、だれの相談か・大項目・活動地域だけ・関わり方で絞る。
// 並びは社会課題と地域が合う順、同じなら待っている時間が長い順(#211。src/lib/domain/caseRanking.ts)。
// 大項目の名前は相談した人の種類で変わる(src/lib/domain/supportAreas.ts)ので、大項目は種類を選んでから選ぶ
import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, cx, ErrorNote, Heading, Lead, Rows, Segmented, SelectField, Spinner, Tip } from '@/components/app/ui'
import { LineIcon } from '@/components/app/LineIcon'
import { CaseColumns, CaseHero, CaseRow } from '@/components/support/CaseRow'
import { Check, Choices } from '@/components/support/formParts'
import { FindRecruitments } from '@/components/support/recruit'
import { FacePicker, useFace } from '@/components/support/useFace'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { AREA_GOALS, areaSubjectsForFace, type AreaSubject } from '@/lib/domain/supportAreas'
import { ButtonLink } from '@/components/app/ButtonLink'

const INVOLVEMENTS = ['notOffered', 'mine', 'all'] as const

// tabs: 相談と手伝いの募集の切り替え(個人の支え手だけ)
function FindCases({ tabs }: { tabs: ReactNode }) {
  const t = useTranslations('support.find')
  const tHome = useTranslations('support.home')
  const tSdgs = useTranslations('sdgs')
  const { options, current, choose } = useFace()
  const [subject, setSubject] = useState<AreaSubject | null>(null)
  const [category, setCategory] = useState<number | null>(null)
  const [localOnly, setLocalOnly] = useState(false)
  const [involvement, setInvolvement] = useState<(typeof INVOLVEMENTS)[number]>('notOffered')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [items, setItems] = useState<SupportCaseItem[] | null>(null)
  const [lockedCount, setLockedCount] = useState(0)
  const [error, setError] = useState<string | null>(null)

  // 1 回に 50 件ずつ。「もっと見る」で続きを足す(絞り込みは API の中で行う)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const query = (offset: number) => {
    const q = new URLSearchParams({ face: current?.key ?? '', involvement })
    if (subject) q.set('subject', subject)
    if (subject && category) q.set('category', String(category))
    if (localOnly) q.set('local', '1')
    if (offset > 0) q.set('offset', String(offset))
    return `/api/support/cases?${q}`
  }
  const [nextOffset, setNextOffset] = useState(0)
  useEffect(() => {
    if (!current) return
    let alive = true
    setItems(null)
    apiFetch<{ cases: SupportCaseItem[]; lockedCount: number; hasMore: boolean; nextOffset: number }>(query(0))
      .then((d) => { if (!alive) return; setItems(d.cases); setLockedCount(d.lockedCount); setHasMore(d.hasMore); setNextOffset(d.nextOffset); setError(null) })
      .catch(() => { if (!alive) return; setItems([]); setHasMore(false); setError(t('loadFailed')) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key, subject, category, localOnly, involvement, t])
  const more = async () => {
    setLoadingMore(true)
    try {
      const d = await apiFetch<{ cases: SupportCaseItem[]; lockedCount: number; hasMore: boolean; nextOffset: number }>(query(nextOffset))
      setItems((prev) => [...(prev ?? []), ...d.cases])
      setLockedCount(d.lockedCount)
      setHasMore(d.hasMore)
      setNextOffset(d.nextOffset)
    } catch {
      setError(t('loadFailed'))
    } finally {
      setLoadingMore(false)
    }
  }

  const subjects = current ? areaSubjectsForFace(current.kind) : []
  const filterSummary = [
    localOnly ? t('localShort') : t('nationwide'),
    subject ? t(`subject${subject}`) : t('subjectAll'),
    subject && category ? tSdgs(`area.${subject}.${category}`) : null,
    involvement === 'notOffered' ? t('notOffered') : involvement === 'mine' ? t('mine') : t('everything'),
  ].filter(Boolean).join(' ・ ')
  // 顔を替えて、選んでいた種類がその顔で選べなくなったら外す
  useEffect(() => {
    if (subject && current && !areaSubjectsForFace(current.kind).includes(subject)) { setSubject(null); setCategory(null) }
  }, [current, subject])

  // 支える側の顔がまだない人には、白い画面でなく登録への道を出す(支えるホームと同じ)
  if (options.length === 0) {
    return (
      <>
        <Lead>{tHome('noFace')}</Lead>
        <ButtonLink href="/support/join" variant="night">{tHome('join')}</ButtonLink>
      </>
    )
  }
  const face = current?.key ?? ''
  const [first, ...rest] = items ?? []
  return (
    <div className="app-full grid grid-cols-1 desk:min-h-[calc(100dvh-64px)] desk:grid-cols-[296px_minmax(0,1fr)]">
      <aside aria-label={t('filters')} className="flex flex-col gap-4 bg-kinari px-6 py-4 max-[22.5rem]:px-4 desk:gap-6 desk:border-r desk:border-line desk:p-8">
        <div className="flex items-center justify-between gap-2">
          <Heading size={2}>{t('title')}</Heading>
          <Tip label={t('tipLabel')}>{t('tip')}</Tip>
        </div>
        {tabs}
        <FacePicker options={options} current={current} onChoose={choose} />
        {/* スマホでは絞り込みを 1 つのボタンにまとめ、開いたときだけ出す(縦に積むと最初の結果まで遠い。画面の見直し 所見 9)。
            閉じているときも、いまの絞り込みをボタンの中に書く */}
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="find-filters"
          onClick={() => setFiltersOpen((v) => !v)}
          className="flex min-h-[48px] items-center justify-between gap-4 rounded-tool border border-line-strong bg-paper px-4 py-1 text-left desk:hidden"
        >
          <span className="flex min-w-0 flex-col">
            <span className="text-body">{t('filters')}</span>
            <span className="truncate text-note text-mist">{filterSummary}</span>
          </span>
          <LineIcon name="down" size={20} className={cx('shrink-0', filtersOpen && 'rotate-180')} />
        </button>
        <div id="find-filters" className={cx('flex-col gap-6 desk:flex', filtersOpen ? 'flex' : 'hidden')}>
          <Choices name="involvement" legend={t('involvement')} value={involvement} onChange={setInvolvement} options={INVOLVEMENTS.map((key) => ({ key, text: key === 'all' ? t('everything') : t(key) }))} />
          <Choices name="subject" legend={t('subject')} value={subject ?? 'ALL'} onChange={(v) => { setSubject(subjects.find((x) => x === v) ?? null); setCategory(null) }}
            options={[{ key: 'ALL' as AreaSubject | 'ALL', text: t('subjectAll') }, ...subjects.map((key) => ({ key, text: t(`subject${key}`) }))]} />
          {/* 大項目の名前は相談した人の種類で変わるので、種類を選んでから出す。札を並べるとスマホで何段にも折り返すので、選ぶ欄にする(AGENTS.md) */}
          {subject && (
            <SelectField label={t('category')} value={category ?? ''} onChange={(e) => setCategory(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t('all')}</option>
              {AREA_GOALS[subject].map((g) => <option key={g} value={g}>{tSdgs(`area.${subject}.${g}`)}</option>)}
            </SelectField>
          )}
          <div className="border-t border-line pt-4"><Check checked={localOnly} onChange={setLocalOnly}>{t('localOnly')}</Check></div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        {!items && <Spinner />}
        {first && <CaseHero item={first} face={face} wide />}
        <div className="flex flex-col gap-4 px-6 py-6 max-[22.5rem]:px-4 desk:px-8">
          <ErrorNote>{error}</ErrorNote>
          {items && (
            <div className="flex items-baseline gap-6 text-note text-mist">
              <span className="flex-1">{t('count', { count: items.length })}</span>
              {rest.length > 0 && <CaseColumns />}
            </div>
          )}
          {rest.length > 0 && <Rows>{rest.map((c) => <CaseRow key={c.id} item={c} face={face} columns />)}</Rows>}
          {hasMore && items && (
            <Button variant="outline" disabled={loadingMore} onClick={() => void more()} className="self-start">{loadingMore ? t('loadingMore') : t('loadMore')}</Button>
          )}
          {lockedCount > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 text-body text-ink-soft">
              <span className="flex items-center gap-2">{t('lockedShort', { count: lockedCount })}<Tip label={t('lockedTipLabel')}>{t('locked', { count: lockedCount })}</Tip></span>
              <ButtonLink href="/me" variant="quiet">{t('lockedLink')}</ButtonLink>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// 手伝いの募集(#242)は、個人の支え手にだけ出す。?tab=recruitments で直接開ける
function Find() {
  const t = useTranslations('support.recruit')
  const me = useReadyMe()
  const { current } = useFace()
  const asked = useSearchParams().get('tab') === 'recruitments'
  const [tab, setTab] = useState<'cases' | 'recruitments'>(asked ? 'recruitments' : 'cases')
  if (!me?.recruitmentsOpen || current?.kind !== 'INDIVIDUAL' || !current.approved) return <FindCases tabs={null} />
  // スペイン語の名前は長く、スマホの幅を超えるので折り返す
  const tabs = <Segmented role="tablist" label={t('tabLabel')} value={tab} onChange={setTab} options={[{ key: 'cases', text: t('tabCases') }, { key: 'recruitments', text: t('title') }]} className="max-w-full self-start [&>button]:whitespace-normal [&>button]:py-1 [&>button]:leading-[1.4]" />
  return tab === 'recruitments' ? <FindRecruitments tabs={tabs} /> : <FindCases tabs={tabs} />
}

export default function FindPage() {
  return (
    <RequireMe>
      {() => <AppFrame tone="support" desk><Find /></AppFrame>}
    </RequireMe>
  )
}
