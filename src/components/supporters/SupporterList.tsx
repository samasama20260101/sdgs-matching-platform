'use client'

// 支え手と団体の一覧(公開)。データはサーバーで読み、ここでは見ている人の地域を先に並べることと、種類の絞り込みだけをする
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, Chip, Facts, RowArrow, Rows, SelectField } from '@/components/app/ui'
import { SupporterAvatar } from './SupporterAvatar'
import { regionFirst, type PublicSupporterType } from '@/lib/domain/publicSupporter'

export type SupporterCardData = {
  id: string
  name: string
  photoUrl: string | null
  type: PublicSupporterType
  nationwide: boolean
  areas: { region_code: string; name_local: string; name_en: string }[]
  resolvedCount: number
  thanksCount: number
}

const TYPES: PublicSupporterType[] = ['NPO', 'CORPORATE', 'GOVERNMENT', 'OTHER']
const PAGE = 20

export function SupporterList({ supporters }: { supporters: SupporterCardData[] }) {
  const t = useTranslations('app.supporters')
  const tType = useTranslations('common.supporterType')
  const locale = useLocale()
  const me = useReadyMe()
  const [type, setType] = useState<PublicSupporterType | null>(null)
  const [shown, setShown] = useState(PAGE)

  const { items, matched } = regionFirst(supporters, me?.person.regionCode ?? null)
  const filtered = type ? items.filter((s) => s.type === type) : items
  const areaName = (a: SupporterCardData['areas'][number]) => (locale === 'ja' ? a.name_local : a.name_en)

  if (supporters.length === 0) return <p className="m-0 text-t14 text-mist">{t('emptyAll')}</p>

  return (
    <div className="flex flex-col gap-4">
      <SelectField label={t('filterLabel')} value={type ?? ''} onChange={(e) => { setType(TYPES.find((key) => key === e.target.value) ?? null); setShown(PAGE) }}>
        <option value="">{t('filterAll')}</option>
        {TYPES.map((key) => <option key={key} value={key}>{tType(key)}</option>)}
      </SelectField>
      {matched.size > 0 && <p className="m-0 text-t12 text-mist">{t('regionFirst', { count: matched.size })}</p>}

      {filtered.length === 0 ? (
        <p className="m-0 text-t14 text-mist">{t('empty')}</p>
      ) : (
        <Rows>
          {filtered.slice(0, shown).map((s) => {
            const areas = s.nationwide ? [t('nationwide')] : s.areas.slice(0, 3).map(areaName)
            const more = s.nationwide ? 0 : Math.max(0, s.areas.length - 3)
            return (
              <li key={s.id}>
                <Link href={`/supporters/${s.id}`} className="flex items-center gap-4 py-4 text-ink no-underline hover:bg-kinari">
                  <SupporterAvatar name={s.name} photoUrl={s.photoUrl} />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 wrap-anywhere text-t14 font-bold leading-[1.6]" title={s.name}>{s.name}</span>
                    <Facts>
                      <span>{tType(s.type)}</span>
                      {areas.length > 0 && <span>{areas.join(' · ')}{more > 0 && ` ${t('othersSuffix', { count: more })}`}</span>}
                      {matched.has(s) && <Chip color="lamp">{t('regionChip')}</Chip>}
                    </Facts>
                    <Facts>
                      <span>{t('resolved', { count: s.resolvedCount })}</span>
                      <span>{t('thanks', { count: s.thanksCount })}</span>
                    </Facts>
                  </span>
                  <RowArrow />
                </Link>
              </li>
            )
          })}
        </Rows>
      )}
      {filtered.length > shown && (
        <Button variant="quiet" onClick={() => setShown((n) => n + PAGE)} className="self-center">{t('showMore', { count: filtered.length - shown })}</Button>
      )}
    </div>
  )
}
