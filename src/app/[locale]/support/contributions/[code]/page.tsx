'use client'

// 指標を世界の中で見る(11/12 定例。引き続き考えることの 3。数の意味は src/lib/domain/score.ts の冒頭)。
// 起こりうる最大・いま困っている人・明日もsamasama で解決した相談・目標(ゼロ)を1枚の図と数で並べる。
// 「解決を、世界の大きさまで積み上げる」はインサイドアウト、「困りごとを、世界からなくす」はアウトサイドイン
// (SDG Compass の考え方。代表が共有)。図の円の大きさは数の比ではない(解決した数は小さすぎて見えなくなるため)
import { useCallback } from 'react'
import { useParams } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { recordLabelKey } from '@/lib/domain/contributionRecord'
import type { SafeCount } from '@/lib/domain/coordinatorStats'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { cx, Disclosure, ErrorNote, Heading, Lead, Rows, SectionLabel } from '@/components/app/ui'
import { BackLink } from '@/components/support/formParts'
import type { WorldCount, WorldPopulation } from '@/lib/domain/worldCount'

type Payload = {
  code: string
  // null = 5 件に満たない数
  resolved: { count: SafeCount; growth: { month: SafeCount; year: SafeCount } }
  mine: number
  facing: WorldCount | null
  possible: WorldPopulation
}

// 図の輪の色と、下の数の印の色をそろえる
const SWATCH = {
  possible: 'bg-kinari border border-line-strong',
  facing: 'bg-kinari-deep border border-mist',
  facingUnknown: 'bg-paper border border-dashed border-mist',
  resolved: 'bg-night',
  goal: 'bg-paper border border-leaf',
}

function Diagram({ hasFacing }: { hasFacing: boolean }) {
  const t = useTranslations('support.world')
  return (
    <svg viewBox="0 0 320 236" role="img" aria-label={t('diagramLabel')} className="mx-auto h-auto w-full max-w-[360px]">
      <circle cx="160" cy="118" r="112" fill="var(--color-kinari)" stroke="var(--color-line-strong)" />
      <circle cx="160" cy="150" r="78" fill={hasFacing ? 'var(--color-kinari-deep)' : 'var(--color-paper)'} stroke="var(--color-mist)" strokeDasharray={hasFacing ? undefined : '5 4'} />
      <circle cx="160" cy="184" r="42" fill="var(--color-night)" />
      <text x="160" y="42" textAnchor="middle" className="fill-ink text-note">{t('possibleRing')}</text>
      <text x="160" y="100" textAnchor="middle" className="fill-ink text-note">{t('facingRing')}</text>
      {!hasFacing && <text x="160" y="116" textAnchor="middle" className="fill-mist text-note">{t('facingUnknownRing')}</text>}
      <text x="160" y="174" textAnchor="middle" className="fill-white text-note">{t('resolvedRing1')}</text>
      <text x="160" y="189" textAnchor="middle" className="fill-white text-note">{t('resolvedRing2')}</text>
      <text x="160" y="204" textAnchor="middle" className="fill-white text-note">{t('resolvedRing3')}</text>
    </svg>
  )
}

function Row({ swatch, title, value, note }: { swatch: string; title: string; value: string; note?: string }) {
  return (
    <li className="flex items-start gap-4 py-4">
      <span className={cx('mt-1 h-4 w-4 shrink-0 rounded-full', swatch)} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-note text-mist">{title}</span>
        <span className="text-head font-light leading-[1.4]">{value}</span>
        {note && <span className="text-note leading-[1.6] text-mist">{note}</span>}
      </div>
    </li>
  )
}

function World() {
  const { code } = useParams<{ code: string }>()
  const t = useTranslations('support.world')
  const tSdgs = useTranslations('sdgs')
  const locale = useLocale()
  const fetcher = useCallback(() => apiFetch<Payload>(`/api/support/indicators/${encodeURIComponent(code)}`), [code])
  const { data, error } = useLoad(fetcher)
  const big = (v: number) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v)
  const labelKey = recordLabelKey(code)
  const label = labelKey ? tSdgs(labelKey) : null
  const mine = data ? t('mine', { count: data.mine }) : ''
  const grown = (n: SafeCount) => (n === null ? t('few') : t('added', { count: n }))
  return (
    <>
      <BackLink href="/support/contributions">{t('back')}</BackLink>
      <div className="flex flex-col gap-1">
        <span className="tabular-nums text-mist">{code}</span>
        <Heading size={2}>{label ?? code}</Heading>
      </div>
      {!data ? (error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : null) : (
        <>
          <section className="flex flex-col gap-4 border-t border-line pt-6">
            <SectionLabel>{t('title')}</SectionLabel>
            <Diagram hasFacing={data.facing !== null} />
            <div className="flex flex-col gap-2 rounded-tool bg-kinari p-4 text-body leading-[1.7]">
              <span><strong>{t('insideOutTitle')}</strong><br />{t('insideOut')}</span>
              <span><strong>{t('outsideInTitle')}</strong><br />{t('outsideIn')}</span>
            </div>
          </section>
          <Rows>
            <Row swatch={SWATCH.possible} title={t('possibleTitle')} value={t('people', { value: big(data.possible.value) })} note={t('possibleNote', { year: data.possible.year, source: data.possible.source, full: data.possible.value.toLocaleString(locale) })} />
            {data.facing ? (
              <Row swatch={SWATCH.facing} title={t('facingTitle')} value={t('people', { value: big(data.facing.value) })} note={t(`facingNote.${data.facing.method}`, { year: data.facing.year, source: data.facing.source, full: data.facing.value.toLocaleString(locale) })} />
            ) : (
              <Row swatch={SWATCH.facingUnknown} title={t('facingTitle')} value={t('facingUnknown')} note={t('facingUnknownNote')} />
            )}
            <Row swatch={SWATCH.resolved} title={t('resolvedTitle')} value={data.resolved.count === null ? t('few') : t('cases', { count: data.resolved.count })} note={data.resolved.count === null ? mine : `${t('growth', { month: grown(data.resolved.growth.month), year: grown(data.resolved.growth.year) })} ・ ${mine}`} />
            <Row swatch={SWATCH.goal} title={t('goalTitle')} value={t('goalValue')} note={t('goalNote')} />
          </Rows>
          <div className="flex flex-col gap-2">
            <p className="m-0 text-note leading-[1.8] text-mist">{t('footnote')}</p>
            <div className="border-y border-line">
              <Disclosure title={t('aboutLabel')}>
                <Lead>{t('about')}</Lead>
                <Lead>{t('countNote')}</Lead>
                <Lead>{t('goalWhy')}</Lead>
              </Disclosure>
            </div>
          </div>
        </>
      )}
    </>
  )
}

export default function WorldPage() {
  return <RequireMe>{() => <AppFrame tone="support"><World /></AppFrame>}</RequireMe>
}
