// 本人が公開した社会貢献の記録(公開・ログイン不要。URL を知っている人だけが見る)。
// サーバーで読み、載せる中身の決まりは src/lib/domain/contributionRecord.ts の publicRecord だけ。だれの記録かは、ここに届かない。
// 止めたページと、もともと無いページは、同じ「見つかりません」にする
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { AppHeader } from '@/components/app/AppShell'
import { Footer } from '@/components/app/Footer'
import { Disclosure, Heading, Lead, Rows, Screen, SectionLabel } from '@/components/app/ui'
import { PublicGlobe } from '@/components/support/record/PublicGlobe'
import { Phrases } from '@/components/app/Phrases'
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
  const times = [
    ...(record.thanks > 0 ? [{ label: t('thanks'), value: t('times', { count: record.thanks }) }] : []),
    ...(record.helped > 0 ? [{ label: t('helped'), value: t('times', { count: record.helped }) }] : []),
  ]
  const heading = (
    <div className="flex flex-col gap-2">
      <Heading>{t('title')}</Heading>
      <Lead>{t(helpOnly ? 'leadHelped' : 'lead')}</Lead>
    </div>
  )
  if (helpOnly) {
    return (
      <Screen>
        <AppHeader />
        <main className="app-page">
          {heading}
          <dl className="m-0 grid grid-cols-2 gap-4 border-y border-line py-4">
            {times.map((s) => (
              <div key={s.label} className="flex flex-col gap-1">
                <dd className="m-0 text-hero font-light leading-[1.4] tabular-nums">{s.value}</dd>
                <dt className="text-note text-mist">{s.label}</dt>
              </div>
            ))}
          </dl>
          <section className="flex flex-col gap-2">
            <SectionLabel>{t('about')}</SectionLabel>
            <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body leading-[1.7] text-ink-soft">
              <li>{t('assurance')}</li>
              <li>{t('helpedCounted')}</li>
            </ul>
          </section>
        </main>
        <Footer />
      </Screen>
    )
  }
  const about = (
    <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body leading-[1.7] text-ink-soft">
      <li>{t('indicatorNote')}</li>
      <li>{t('howCounted')}</li>
      {record.helped > 0 && <li>{t('helpedCounted')}</li>}
      <li>{t('ownMethod', { issuer: recordIssuer(locale) })}</li>
    </ul>
  )
  // 地球に渡すのは件数だけ。灯りはすべて同じ色で、どの相談に「ありがとう」がなかったかを見せない
  const column = 'mx-auto w-full max-w-[640px] px-6 min-[688px]:px-0 desk:mx-0 desk:max-w-none desk:px-0'
  return (
    <Screen>
      <AppHeader />
      <main className="app-page">
        <div className="app-full relative flex flex-col gap-6 pt-6 desk:min-h-[calc(100dvh-4rem)] desk:justify-center desk:py-10 desk:pl-[calc(55%+56px)] desk:pr-14">
          <div className={column}>{heading}</div>
          <div className="bg-night-deep pt-6 text-white desk:bg-transparent desk:pt-0 desk:text-ink print:bg-transparent print:text-ink">
            <dl className={`m-0 flex flex-col gap-4 desk:flex-row desk:flex-wrap desk:gap-x-12 ${column}`}>
              {[{ label: t('lights'), value: t('cases', { count: record.resolvedCases }) }, ...times].map((s) => (
                <div key={s.label} className="flex items-end justify-between gap-4 desk:flex-col desk:items-start desk:justify-end desk:gap-2">
                  <dt className="text-note leading-[1.6] text-pretty [word-break:auto-phrase]"><Phrases text={s.label} /></dt>
                  <dd className="m-0 shrink-0 text-hero font-light leading-none tabular-nums">{s.value}</dd>
                </div>
              ))}
            </dl>
            <div className="relative h-[calc(min(292px,100vw-94px)+40px)] desk:absolute desk:inset-y-0 desk:left-0 desk:h-auto desk:w-[55%] desk:bg-night-deep print:hidden">
              <div className="absolute inset-0 text-white desk:sticky desk:inset-auto desk:top-0 desk:h-[calc(100dvh-4rem)]"><PublicGlobe count={record.resolvedCases} /></div>
            </div>
          </div>
          <div className={`flex flex-col gap-4 ${column}`}>
            {record.indicators.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="m-0 text-lead font-bold leading-[1.6]">{t('problems')}</h2>
                <Rows>
                  {record.indicators.map(({ code, count }) => {
                    const key = recordLabelKey(code)
                    return (
                      <li key={code} className="flex items-center justify-between gap-4 py-3">
                        <span className="min-w-0 text-body leading-[1.6] text-pretty [word-break:auto-phrase]">{key && tSdgs(key)}</span>
                        <span className="shrink-0 text-head font-light tabular-nums">{t('cases', { count })}</span>
                      </li>
                    )
                  })}
                </Rows>
              </section>
            )}
            <p className="m-0 text-note leading-[1.7] text-mist">{t('assurance')}</p>
            <div className="border-y border-line print:hidden"><Disclosure title={t('about')}>{about}</Disclosure></div>
            {/* 紙では押して開けないので、開いた形で出す */}
            <section className="hidden flex-col gap-2 print:flex"><SectionLabel>{t('about')}</SectionLabel>{about}</section>
          </div>
        </div>
      </main>
      <Footer />
    </Screen>
  )
}
