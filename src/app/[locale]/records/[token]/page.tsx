// 本人が公開した社会貢献の記録(公開・ログイン不要。URL を知っている人だけが見る)。
// サーバーで読み、載せる中身の決まりは src/lib/domain/contributionRecord.ts の publicRecord だけ。だれの記録かは、ここに届かない。
// 止めたページと、もともと無いページは、同じ「見つかりません」にする
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { Heading, Lead, Rows, Screen, SectionLabel } from '@/components/app/ui'
import { recordIssuer, recordLabelKey } from '@/lib/domain/contributionRecord'
import { findPublishedRecord } from '@/lib/server/recordPublications'

export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ locale: string; token: string }> }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params
  const [t, tShell] = await Promise.all([getTranslations({ locale, namespace: 'support.record' }), getTranslations({ locale, namespace: 'app.shell' })])
  return { title: `${t('title')} | ${tShell('brand')}`, robots: { index: false, follow: false }, referrer: 'no-referrer' }
}

export default async function RecordPage({ params }: PageProps) {
  const { locale, token } = await params
  const record = await findPublishedRecord(token)
  if (!record) notFound()
  const [t, tSdgs] = await Promise.all([getTranslations({ locale, namespace: 'support.record' }), getTranslations({ locale, namespace: 'sdgs' })])
  // 手伝いだけの人(#242)には、相談の数・指標・その数え方を出さない。手伝いが 0 回の人には、手伝いのことを何も出さない
  const helpOnly = record.resolvedCases === 0 && record.helped > 0
  const totals = [
    ...(helpOnly ? [] : [{ label: t('resolved'), value: t('cases', { count: record.resolvedCases }) }]),
    ...(helpOnly && record.thanks === 0 ? [] : [{ label: t('thanks'), value: t('times', { count: record.thanks }) }]),
    ...(record.helped > 0 ? [{ label: t('helped'), value: t('times', { count: record.helped }) }] : []),
  ]
  return (
    <Screen>
      <AppHeader />
      <main className="app-page" data-side="support">
        <div className="flex flex-col gap-2">
          <Heading>{t('title')}</Heading>
          <Lead>{t(helpOnly ? 'leadHelped' : 'lead')}</Lead>
        </div>
        <dl className="m-0 grid grid-cols-2 gap-4 border-y border-line py-4">
          {totals.map((s) => (
            <div key={s.label} className="flex flex-col gap-1">
              <dd className="m-0 text-title font-light leading-[1.4] tabular-nums">{s.value}</dd>
              <dt className="text-note text-mist">{s.label}</dt>
            </div>
          ))}
        </dl>
        {!helpOnly && <section className="flex flex-col gap-4">
          <SectionLabel>{t('indicators')}</SectionLabel>
          {record.indicators.length > 0 && (
            <Rows>
              {record.indicators.map(({ code, count }) => {
                const key = recordLabelKey(code)
                return (
                  <li key={code} className="flex items-center gap-4 py-4">
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-note tabular-nums text-mist">{code}</span>
                      <span className="text-body leading-[1.6]">{key && tSdgs(key)}</span>
                    </span>
                    <span className="shrink-0 text-head font-light tabular-nums">{t('cases', { count })}</span>
                  </li>
                )
              })}
            </Rows>
          )}
          <p className="m-0 text-note leading-[1.7] text-mist">{t('indicatorNote')}</p>
        </section>}
        <section className="flex flex-col gap-2">
          <SectionLabel>{t('about')}</SectionLabel>
          <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body leading-[1.7] text-ink-soft">
            <li>{t('assurance')}</li>
            {!helpOnly && <li>{t('howCounted')}</li>}
            {record.helped > 0 && <li>{t('helpedCounted')}</li>}
            {!helpOnly && <li>{t('ownMethod', { issuer: recordIssuer(locale) })}</li>}
          </ul>
        </section>
      </main>
      <Footer />
    </Screen>
  )
}
