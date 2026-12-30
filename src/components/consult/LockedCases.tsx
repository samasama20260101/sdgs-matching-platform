'use client'

// まだ読めない代理の相談(#229)。支える側の「相談をさがす」と同じ案内を、ホームとやりとりの一覧の下に出す。題と中身は出さない。
//   MFA = 2段階認証がまだ(「マイページ」で確かめる)/ CONSENT = 支え手向け利用規約への同意がまだ(相談を開くと同意の画面が出る)
import { useTranslations } from 'next-intl'
import { Frame, Tip } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import type { MyCaseItem } from './MyCases'

export function LockedCases({ items }: { items: MyCaseItem[] }) {
  const t = useTranslations('app.home')
  const tFind = useTranslations('support.find')
  const tProxy = useTranslations('support.proxy')
  const mfa = items.filter((c) => c.locked === 'MFA').length
  const needsConsent = items.find((c) => c.locked === 'CONSENT')
  if (mfa === 0 && !needsConsent) return null
  return (
    <Frame title={t('proxy')}>
      {mfa > 0 && (
        <div className="flex flex-col items-start text-body text-ink-soft">
          <span className="flex items-center gap-2">{tFind('lockedShort', { count: mfa })}<Tip label={tFind('lockedTipLabel')}>{tFind('locked', { count: mfa })}</Tip></span>
          <ButtonLink href="/me" variant="quiet" className="text-left">{tFind('lockedLink')}</ButtonLink>
        </div>
      )}
      {needsConsent && (
        <div className="flex flex-col items-start text-body text-ink-soft">
          <span>{tProxy('needsConsent')}</span>
          <ButtonLink href={`/cases/${needsConsent.id}`} variant="quiet" className="text-left">{tProxy('toConsent')}</ButtonLink>
        </div>
      )}
    </Frame>
  )
}
