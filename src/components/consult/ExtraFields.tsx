'use client'

// 「いつから」「どうなってほしいか」(どちらも任意)。相談を書く画面と体験ページで、本文の下で開いて書く(docs/ui_rules.md「画面の文の量」)。
// 出したときにもう書いてあれば(ログインから戻った・段を戻った・例文を入れた)、送る内容が見えるように開いて出す
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Disclosure, TextField } from '@/components/app/ui'
import { EXTRA_MAX } from '@/lib/domain/intake'

type Extra = { since: string; wish: string }

export function ExtraFields({ since, wish, onChange }: Extra & { onChange: (changed: Partial<Extra>) => void }) {
  const t = useTranslations('consult.write')
  const [written] = useState(() => (since + wish).trim().length > 0)
  return (
    <div className="border-y border-line">
      <Disclosure title={t('extra')} mark={<span className="text-note font-normal text-mist">{t('optional')}</span>} defaultOpen={written}>
        <TextField label={t('since')} value={since} maxLength={EXTRA_MAX} onChange={(e) => onChange({ since: e.target.value })} />
        <TextField label={t('wish')} value={wish} maxLength={EXTRA_MAX} onChange={(e) => onChange({ wish: e.target.value })} />
      </Disclosure>
    </div>
  )
}
