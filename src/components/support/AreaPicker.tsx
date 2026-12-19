'use client'

// 社会課題(相談者の種類 × SDGs のゴール)を選ぶ札。個人の支え手の「得意なこと」と、支援団体の「取り組む社会課題」(#211)で同じ部品を使う。
// 大項目の名前は相談者の種類で違うので、種類ごとに折りたたんで並べる(30 の札が縦に並ぶと長い。画面の見直し 所見 16)。選んだ数を見出しに出す。
// 値は "COMPANY:8" の形。どの組み合わせを受けるかはサーバーが sanitizeSkillAreas で決める
import { useTranslations } from 'next-intl'
import { chipOff, chipOn, cx } from '@/components/app/ui'
import { AREA_GOALS, areaKey, type AreaSubject } from '@/lib/domain/supportAreas'

export function AreaPicker({ subjects, value, onChange }: { subjects: readonly AreaSubject[]; value: readonly string[]; onChange: (next: string[]) => void }) {
  const t = useTranslations('support.join')
  const tSdgs = useTranslations('sdgs')
  return (
    <>
      {subjects.map((subject) => (
        <details key={subject} className="group rounded-tool border border-line bg-paper px-3">
          <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-2 text-t13_5 font-bold">
            <span>{t(`skillsFor.${subject}`)}</span>
            <span className="flex items-center gap-2 text-t12 font-normal text-mist">
              {t('skillsPicked', { count: value.filter((k) => k.startsWith(`${subject}:`)).length })}
              <span aria-hidden className="group-open:rotate-180">⌄</span>
            </span>
          </summary>
          <div className="flex flex-wrap gap-1.5 pb-3">
            {AREA_GOALS[subject].map((g) => {
              const key = areaKey(subject, g)
              const on = value.includes(key)
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== key) : [...value, key])} className={cx('min-h-[36px] rounded-full px-3 text-t12_5 font-bold', on ? chipOn : chipOff)}>
                  {tSdgs(`area.${subject}.${g}`)}
                </button>
              )
            })}
          </div>
        </details>
      ))}
    </>
  )
}
