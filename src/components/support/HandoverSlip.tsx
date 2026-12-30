'use client'

// 引き継ぎコードを書いた、本人に渡す紙。代理で登録した直後・コードを再発行したとき・運営が発行したときに出す。
// 印刷すると、この部分だけが紙に出る(data-print-only。globals.css)。読むのは相談する本人なので、文字の大きさは相談する側に合わせる(data-side)。
// 紺の面は印刷で地の色が消えて白い文字が読めなくなるので、コードは白い面に大きく出す
import { useLocale, useTranslations } from 'next-intl'
import { Button, Lead, SectionLabel, Tip } from '@/components/app/ui'
import { formatNewsDate } from '@/lib/news/format'

export type IssuedCode = { code: string; expiresAt: string }

// 紙で渡すので、アドレスを文字で出す
const HANDOVER_ADDRESS = 'https://app.samasama.site/handover'
export const CONTACT_ADDRESS = 'https://app.samasama.site/contact'

export function HandoverSlip({ issued }: { issued: IssuedCode }) {
  const t = useTranslations('support.proxy')
  const locale = useLocale()
  return (
    <div className="flex flex-col gap-4">
      <section data-side="consult" data-print-only className="flex flex-col gap-4 border-y border-line py-6">
        <div className="flex items-center gap-2">
          <SectionLabel>{t('code')}</SectionLabel>
          <span className="print:hidden"><Tip label={t('codeTipLabel')}>{t('codeTip')}</Tip></span>
        </div>
        <span className="font-mono text-title tracking-[0.2em]">{issued.code}</span>
        <Slip text={t('slip.use')} address={HANDOVER_ADDRESS} />
        <Slip text={t('slip.until', { date: formatNewsDate(issued.expiresAt, locale) })} />
        <Slip text={t('slip.contact')} address={CONTACT_ADDRESS} />
      </section>
      <Lead>{t('handOnPaper')}</Lead>
      <Button tone="support" variant="night" className="self-start" onClick={() => window.print()}>{t('print')}</Button>
    </div>
  )
}

function Slip({ text, address }: { text: string; address?: string }) {
  return <p className="m-0 flex flex-col gap-1 text-body leading-[1.7] text-pretty">{text}{address && <span className="break-all text-note text-mist">{address}</span>}</p>
}
