'use client'

// 社会課題(相談者の種類 × SDGs のゴール)を選ぶ札。個人の支え手の「得意なこと」と、支援団体の「取り組む社会課題」(#211)で同じ部品を使う。
// 大項目の名前は相談者の種類で違うので、種類ごとに折りたたんで並べる(30 の札が縦に並ぶと長い。画面の見直し 所見 16)。選んだ数を見出しに出す。
// 値は "COMPANY:8" の形。どの組み合わせを受けるかはサーバーが sanitizeSkillAreas で決める
import { useTranslations } from 'next-intl'
import { LineIcon } from '@/components/app/LineIcon'
import { chipOff, chipOn, cx } from '@/components/app/ui'
import { AREA_GOALS, areaKey, type AreaSubject } from '@/lib/domain/supportAreas'

export function AreaPicker({ subjects, value, onChange }: { subjects: readonly AreaSubject[]; value: readonly string[]; onChange: (next: string[]) => void }) {
  const t = useTranslations('support.join')
  const tSdgs = useTranslations('sdgs')
  return (
    <div className="flex flex-col divide-y divide-line border-y border-line">
      {subjects.map((subject) => (
        <details key={subject} className="group">
          <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-4 text-body [&::-webkit-details-marker]:hidden">
            <span>{t(`skillsFor.${subject}`)}</span>
            <span className="flex shrink-0 items-center gap-2 text-note text-mist">
              {t('skillsPicked', { count: value.filter((k) => k.startsWith(`${subject}:`)).length })}
              <LineIcon name="down" size={20} className="text-ink group-open:rotate-180" />
            </span>
          </summary>
          <div className="flex flex-wrap gap-2 pb-4">
            {AREA_GOALS[subject].map((g) => {
              const key = areaKey(subject, g)
              const on = value.includes(key)
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== key) : [...value, key])} className={cx('min-h-[40px] rounded-tool px-4 text-left text-body', on ? chipOn : chipOff)}>
                  {tSdgs(`area.${subject}.${g}`)}
                </button>
              )
            })}
          </div>
        </details>
      ))}
    </div>
  )
}
