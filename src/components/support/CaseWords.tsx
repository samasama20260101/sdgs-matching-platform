'use client'

// 相談者が書いた言葉。本文のすぐ下に、いつから・どうなってほしいか・書き足し(#193、古い順)を続けて出す。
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
    <div className="flex flex-col gap-4">
      <p className="m-0 whitespace-pre-wrap text-lead leading-[1.9]">{c.description}</p>
      {facts.length > 0 && (
        <dl className="m-0 flex flex-col gap-1 text-body leading-[1.7]">
          {facts.map((f) => (
            <div key={f.key}>
              <dt className="mr-4 inline text-mist">{f.label}</dt>
              <dd className="m-0 inline whitespace-pre-wrap wrap-anywhere">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
