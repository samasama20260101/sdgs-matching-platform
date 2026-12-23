'use client'

// 相談者が書いた言葉。本文のあとに、いつから・どうなったらよいか・書き足し(#193、古い順)を表で並べる。
// 支え手の相談の画面と、コーディネーターの画面で同じ形にする
import { useLocale, useTranslations } from 'next-intl'
import { addendumDate } from '@/lib/domain/caseAddenda'

export type CaseWordsValue = { description: string; since: string | null; wish: string | null; addenda: { id: string; body: string; createdAt: string }[] }

export function CaseWords({ c }: { c: CaseWordsValue }) {
  const t = useTranslations('support.case')
  const locale = useLocale()
  const facts = [
    ...(c.since ? [{ key: 'since', label: t('since'), value: c.since }] : []),
    ...(c.wish ? [{ key: 'wish', label: t('wish'), value: c.wish }] : []),
    ...c.addenda.map((a) => ({ key: a.id, label: t('addedOn', { date: addendumDate(a.createdAt, locale) }), value: a.body })),
  ]
  return (
    <>
      <p className="m-0 whitespace-pre-wrap text-lead leading-[1.9]">{c.description}</p>
      {facts.length > 0 && (
        <dl className="m-0 flex flex-col divide-y divide-line border-y border-line text-body">
          {facts.map((f) => (
            <div key={f.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-4 py-4">
              <dt className="text-mist">{f.label}</dt>
              <dd className="m-0 whitespace-pre-wrap">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}
