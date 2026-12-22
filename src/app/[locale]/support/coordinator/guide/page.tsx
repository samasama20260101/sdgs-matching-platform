'use client'

// コーディネーターの「使い方」(#212)。動画ができたら VIDEOS に YouTube の動画 ID を入れると、手順の上に出る
import { useTranslations } from 'next-intl'
import { Card, Lead } from '@/components/app/ui'
import { CoordinatorPage } from '@/components/coordinator/CoordinatorPage'

const STEPS = ['step1', 'step2', 'step3', 'step4', 'step5'] as const
const VIDEOS: Partial<Record<(typeof STEPS)[number], string>> = {}

export default function CoordinatorGuidePage() {
  const t = useTranslations('support.coordinator')
  return (
    <CoordinatorPage back="settings" title={t('settings.guide')}>
      {(face) => (
        // 市区町村にはチームの設定がない
        STEPS.filter((s) => s !== 'step4' || face.orgType !== 'MUNICIPALITY').map((s, i) => (
          <Card key={s} tone="support" className="flex flex-col gap-2 p-4">
            {VIDEOS[s] && <iframe src={`https://www.youtube-nocookie.com/embed/${VIDEOS[s]}`} title={t(`guide.${s}`)} allow="encrypted-media; picture-in-picture; fullscreen" loading="lazy" className="aspect-video w-full rounded-tool border-0" />}
            <span className="text-t14_5 font-bold">{i + 1}. {t(`guide.${s}`)}</span>
            <Lead>{t(`guide.${s}Body`)}</Lead>
          </Card>
        ))
      )}
    </CoordinatorPage>
  )
}
