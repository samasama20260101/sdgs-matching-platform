'use client'

// 公開ページの地球。渡すのは件数だけで、灯りはすべて同じ黄色にする(どの相談に「ありがとう」がなかったかを見せない)。押しても何も出ない
import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Globe } from '@/lib/client/globe'
import { globeLayout, turns } from '@/lib/domain/globe'
import { useDesk } from '@/lib/client/useDesk'
import { GlobeCanvas, TurnButtons } from './GlobeCanvas'

export function PublicGlobe({ count }: { count: number }) {
  const t = useTranslations('support.contrib.globe')
  const desk = useDesk()
  const [globe] = useState(() => new Globe())
  // サーバーで描いた直後は狭い幅の形なので、パソコンの幅だと分かったら canvas ごと作り直して置き直す(key)
  const layout = useCallback((w: number, h: number) => globeLayout(desk ? 'public' : 'phone', w, h), [desk])
  useEffect(() => {
    globe.setLights(Array.from({ length: count }, () => true))
    globe.redraw()
  }, [globe, count])
  return (
    <>
      <div role="img" aria-label={t('label', { count })} className="absolute inset-0"><GlobeCanvas key={String(desk)} globe={globe} layout={layout} turnable={turns(count)} /></div>
      {turns(count) && <TurnButtons globe={globe} />}
    </>
  )
}
