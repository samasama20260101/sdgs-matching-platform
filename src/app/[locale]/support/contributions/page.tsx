'use client'

// わたしの社会貢献(盤 30)。11/12 の定例で、関わった解決した相談の数(m)をいちばん大きく出し、
// 指標ごとの数から「世界の中で見る」へつなぐ形にした。その数だけを紺の面に置く(#219)。人口を掛けるスコアは出さない。ありがとうと、手伝いに参加した回数(#242。1 回以上あるときだけ)は別に数える
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { fetchContributions } from '@/lib/client/contributions'
import { useLoad } from '@/lib/client/useLoad'
import { recordLabelKey } from '@/lib/domain/contributionRecord'
import { Link } from '@/i18n/navigation'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { useReadyMe } from '@/components/app/SessionProvider'
import { LineIcon } from '@/components/app/LineIcon'
import { LinkRow } from '@/components/support/formParts'
import { PublicationContents, PublicationRow } from '@/components/support/RecordPublication'
import { cx, ErrorNote, Facts, Lead, NightBand, RowArrow, Rows, SectionLabel, Tip } from '@/components/app/ui'
import { formatNewsDate } from '@/lib/news/format'

function Contributions() {
  const t = useTranslations('support.contrib')
  const tSdgs = useTranslations('sdgs')
  const locale = useLocale()
  const tBadge = useTranslations('sdgs.badge')
  const [thanksOpen, setThanksOpen] = useState(false)
  const { data, error } = useLoad(fetchContributions)
  // 2段階認証を「マイページ」でできるのは、支援団体のメンバーだけ
  const me = useReadyMe()
  const canVerify = me?.faces.organizations.some((o) => o.supporter) === true
  const label = (code: string) => { const key = recordLabelKey(code); return key ? tSdgs(key) : code }
  // 記録を読めなかったときも、公開は止められるようにする
  if (!data) return error ? <><ErrorNote>{t('loadFailed')}</ErrorNote><Rows><PublicationRow /></Rows></> : null
  const s = data.summary
  const words = Object.entries(data.thanksWords).sort((a, b) => b[1] - a[1])
  return (
    <>
      <NightBand>
        <h1 className="m-0 text-lead font-bold leading-[1.6]">{t('title')}</h1>
        <div className="flex flex-col gap-2">
          {/* i の色は白い面の上のものなので、紺の面の上で読める色に替える */}
          <span className="flex items-center gap-2 text-body text-on-night [&>button]:text-on-night">{t('mLabel')}<Tip label={t('howCountedLabel')}>{t('howCounted')}</Tip></span>
          <span className="text-hero font-light leading-none tabular-nums">{s.resolvedCases.toLocaleString(locale)}<span className="ml-1 text-body font-normal">{t('unit')}</span></span>
        </div>
        <span className="text-body text-on-night">{t('growth', { month: s.growth.month, year: s.growth.year })}</span>
      </NightBand>
      <Rows>
        <li>
          {words.length === 0 ? (
            <div className="flex min-h-[56px] items-center justify-between gap-4 py-2">
              <span>{t('thanks')}</span>
              <span className="text-title font-light leading-none tabular-nums">{s.thanks.toLocaleString(locale)}</span>
            </div>
          ) : (
            <button type="button" aria-expanded={thanksOpen} aria-controls="thanks-words" onClick={() => setThanksOpen((v) => !v)} className="flex min-h-[56px] w-full items-center gap-4 py-2 text-left text-ink">
              <span className="flex-1">{t('thanks')}</span>
              <span className="text-title font-light leading-none tabular-nums">{s.thanks.toLocaleString(locale)}</span>
              <LineIcon name="down" size={20} className={cx('shrink-0', thanksOpen && 'rotate-180')} />
            </button>
          )}
          {/* 贈られた言葉ごとの数。1回のありがとうで言葉をいくつか選べるので、足すとありがとうの数より多くなることがある */}
          <ul id="thanks-words" hidden={!thanksOpen} className="m-0 mb-4 list-none rounded-tool bg-kinari px-4 py-2">
            {words.map(([key, count]) => (
              <li key={key} className="flex items-baseline justify-between gap-4 py-2">
                <span>{tBadge(key)}</span>
                <span className="tabular-nums">{count.toLocaleString(locale)}</span>
              </li>
            ))}
          </ul>
        </li>
        {data.helped > 0 && (
          <li className="flex min-h-[56px] items-center justify-between gap-4 py-2">
            <span>{t('helped')}</span>
            <span className="text-title font-light leading-none tabular-nums">{t('helpedTimes', { count: data.helped })}</span>
          </li>
        )}
      </Rows>
      {Object.keys(s.byIndicator).length > 0 && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <SectionLabel>{t('byIndicator')}</SectionLabel>
            <span className="text-note text-mist">{t('worldHint')}</span>
          </div>
          <Rows>
            {Object.entries(s.byIndicator).map(([code, n]) => (
              <li key={code}>
                <Link href={`/support/contributions/${code}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="text-note tabular-nums text-mist">{code}</span>
                    <span className="text-body leading-[1.6]">{label(code)}</span>
                  </span>
                  <span className="shrink-0 text-head font-light tabular-nums">{t('perIndicator', { count: n })}</span>
                  <RowArrow />
                </Link>
              </li>
            ))}
          </Rows>
        </section>
      )}
      {data.indicatorsHidden && <p className="m-0 text-note leading-[1.7] text-mist">{t(canVerify ? 'hiddenIndicators' : 'hiddenIndicatorsNoAccess')}</p>}
      <section className="flex flex-col gap-4">
        <SectionLabel>{t('share.title')}</SectionLabel>
        {!data.certificate && <Lead>{t(me?.recruitmentsOpen ? 'share.emptyRecruit' : 'share.empty')}</Lead>}
        <PublicationContents helped={data.helped > 0} />
        <Rows>
          <PublicationRow />
          {data.certificate ? <LinkRow href="/support/contributions/certificate" note={t('share.certificateNote')}>{t('share.certificate')}</LinkRow> : (
            <li className="flex min-h-[56px] flex-col justify-center py-2 text-mist">
              <span className="text-body">{t('share.certificate')}</span>
              <span className="text-note">{t('share.certificateNote')}</span>
            </li>
          )}
        </Rows>
      </section>
      <section className="flex flex-col gap-4">
        <div className="flex items-center gap-2"><SectionLabel>{t('records')}</SectionLabel><Tip label={t('keepLabel')}>{t('keep')}</Tip></div>
        {data.records.length === 0 ? <Lead>{t('noRecords')}</Lead> : (
          <Rows>
            {data.records.map((r, i) => (
              <li key={i} className="flex flex-col gap-1 py-4">
                <span className="text-body">{r.kind === 'THANKS' ? t('thanksArrived') : r.kind === 'HELPED' ? t('helpedRecord', { name: r.organization ?? '' }) : t('resolvedRecord', { count: r.indicatorCount })}</span>
                <Facts><span>{formatNewsDate(r.at, locale)}</span>{r.kind !== 'HELPED' && <span>{r.organization ? t('asMemberOf', { name: r.organization }) : t('asIndividual')}</span>}</Facts>
              </li>
            ))}
          </Rows>
        )}
      </section>
    </>
  )
}

export default function ContributionsPage() {
  return <RequireMe>{() => <AppFrame tone="support"><Contributions /></AppFrame>}</RequireMe>
}
