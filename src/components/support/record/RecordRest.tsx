'use client'

// 「わたしの社会貢献」の一覧の下: 届いた「ありがとう」・手伝い・記録の公開・証明書・数え方。0 回のものの行は出さない
import { useLocale, useTranslations } from 'next-intl'
import type { ContributionsPayload, RecordState } from '@/lib/client/contributions'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Rows } from '@/components/app/ui'
import { FoldRow, LinkRow } from '@/components/support/formParts'
import { PublicationRow } from '@/components/support/RecordPublication'

const COUNT = 'shrink-0 text-head font-light tabular-nums'

export function RecordRest({ data, publication }: { data: ContributionsPayload; publication: { data: RecordState | null; error: unknown } }) {
  const t = useTranslations('support.contrib')
  const tRecord = useTranslations('support.record')
  const tBadge = useTranslations('sdgs.badge')
  const locale = useLocale()
  const recruitmentsOpen = useReadyMe()?.recruitmentsOpen === true
  const thanks = data.summary.thanks
  const words = Object.entries(data.thanksWords).sort((a, b) => b[1] - a[1])
  const received = <span className={COUNT}>{t('times', { count: thanks.toLocaleString(locale) })}</span>
  return (
    <Rows className="border-t-0">
      {thanks > 0 && (words.length === 0 ? <li className="flex min-h-[56px] items-center justify-between gap-4 py-2"><span>{t('thanks')}</span>{received}</li> : (
        <FoldRow title={t('thanks')} value={received}>
          {/* 贈られた言葉ごとの数。1回のありがとうで言葉をいくつか選べるので、足すとありがとうの数より多くなることがある */}
          <ul className="m-0 list-none rounded-tool bg-kinari px-4 py-2">
            {words.map(([key, count]) => (
              <li key={key} className="flex items-baseline justify-between gap-4 py-2">
                <span>{tBadge(key)}</span>
                <span className="tabular-nums">{count.toLocaleString(locale)}</span>
              </li>
            ))}
          </ul>
        </FoldRow>
      ))}
      {recruitmentsOpen && data.helped > 0 && (
        <li className="flex min-h-[56px] items-center justify-between gap-4 py-2"><span>{t('helped')}</span><span className={COUNT}>{t('helpedTimes', { count: data.helped })}</span></li>
      )}
      <PublicationRow state={publication} helped={data.helped > 0} />
      {data.certificate && <LinkRow href="/support/contributions/certificate">{t('share.certificate')}</LinkRow>}
      <FoldRow title={t('about')}>
        <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('howCounted')}</p>
        {data.lights.length > 0 && <p className="m-0 text-body leading-[1.7] text-ink-soft">{tRecord('indicatorNote')}</p>}
        <p className="m-0 text-body leading-[1.7] text-ink-soft">{t('keep')}</p>
      </FoldRow>
    </Rows>
  )
}
