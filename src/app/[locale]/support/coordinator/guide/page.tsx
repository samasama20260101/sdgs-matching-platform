'use client'

// コーディネーターの「使い方」(#212)。動画ができたら VIDEOS に YouTube の動画 ID を入れると、手順の上に出る
import { useTranslations } from 'next-intl'
import { Lead } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'
import { StepNumber } from '@/components/support/formParts'

const STEPS = ['step1', 'step2', 'step3', 'step4', 'step5'] as const
const VIDEOS: Partial<Record<(typeof STEPS)[number], string>> = {}

export default function CoordinatorGuidePage() {
  const t = useTranslations('support.coordinator')
  return (
    <CoordinatorPage back="settings" title={t('settings.guide')}>
      {(face) => (
        <ol className="m-0 flex list-none flex-col divide-y divide-line border-y border-line p-0">
          {/* 市区町村にはチームの設定がない */}
          {STEPS.filter((s) => s !== 'step4' || face.orgType !== 'MUNICIPALITY').map((s, i) => (
            <li key={s} className="flex flex-col gap-4 py-4">
              {VIDEOS[s] && <iframe src={`https://www.youtube-nocookie.com/embed/${VIDEOS[s]}`} title={t(`guide.${s}`)} allow="encrypted-media; picture-in-picture; fullscreen" loading="lazy" className="aspect-video w-full rounded-tool border-0" />}
              <div className="flex items-baseline gap-4">
                <StepNumber n={i + 1} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-body font-bold">{t(`guide.${s}`)}</span>
                  <Lead>{t(`guide.${s}Body`)}</Lead>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </CoordinatorPage>
  )
}
