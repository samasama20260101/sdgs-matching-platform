'use client'

// 提案の相談先 1 件。相談の画面(Referrals)と体験ページの見本(SuggestionSample)が同じこの部品を使うので、
// ここを変えると見本も変わる(見本だけを別に作らない)。
// 1 件は名前・理由・相談の手段と、できること(電話する・サイトを見る・運営から伝えてもらう)だけにする
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ButtonAnchor } from '@/components/app/ButtonLink'
import { Button, Disclosure, Facts } from '@/components/app/ui'

// つなぐ先。関数を渡すと、どこにもつながず、押したときにそれを呼ぶ(見本)
type Contact = string | (() => void) | null

export function SuggestionItem({ kind, name, facts, reason, hours, call, website, share, foldable = false, children }: {
  kind: string
  name: ReactNode
  // ORGANIZATION = 支援団体 / COMPANY = 会社(#207。審査も推薦もしていないので、サイトのリンクに nofollow を付ける) / ほか = 公的な窓口
  // facts: 種類の右に並べる短い事実(地域・相談の手段など)
  facts: readonly string[]
  reason: string | null
  hours: string | null
  call: Contact
  website: Contact
  // 「運営から伝えてもらう」か、頼んだあとの状態
  share?: ReactNode
  // 名前と事実だけを出し、押すと残りが開く形にする
  foldable?: boolean
  // 押したあとに、いちばん下に出すもの
  children?: ReactNode
}) {
  const t = useTranslations('consult.referrals')
  const head = (
    <span className="flex flex-col gap-1">
      <span className="text-lead font-bold leading-[1.6]">{name}</span>
      <Facts className="font-normal">
        <span>{kind === 'COMPANY' ? t('companies.company') : kind === 'ORGANIZATION' ? t('organization') : t('public')}</span>
        {facts.map((fact) => <span key={fact}>{fact}</span>)}
      </Facts>
    </span>
  )
  const detail = (
    <>
      {reason && <span className="text-body leading-[1.8]">{reason}</span>}
      {hours && <span className="text-note text-mist">{hours}</span>}
      <span className="flex flex-wrap items-center gap-x-6">
        {call && (typeof call === 'string'
          ? <ButtonAnchor href={call} variant="quiet">{t('call')}</ButtonAnchor>
          : <Button variant="quiet" onClick={call}>{t('call')}</Button>)}
        {website && (typeof website === 'string'
          ? <ButtonAnchor href={website} target="_blank" rel={kind === 'COMPANY' ? 'noopener noreferrer nofollow' : 'noopener noreferrer'} variant="quiet">{t('website')}</ButtonAnchor>
          : <Button variant="quiet" onClick={website}>{t('website')}</Button>)}
        {share}
      </span>
      {children}
    </>
  )
  return foldable
    ? <li><Disclosure title={head}><div className="flex flex-col gap-2">{detail}</div></Disclosure></li>
    : <li className="flex flex-col gap-2 pb-2 pt-4">{head}{detail}</li>
}
