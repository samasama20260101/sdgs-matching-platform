'use client'

// 代理で相談を登録する前に、本人に見せるか印刷して渡す説明(支え手向け利用規約 第4条2項・プライバシーポリシー 第3条3項、#224)。
// 読むのは相談する本人なので、文字の大きさは相談する側に合わせる(data-side)。
// 印刷すると、この説明だけが紙に出る(data-print-only。globals.css)
import { useTranslations } from 'next-intl'
import { ButtonAnchor, ButtonLink } from '@/components/app/ButtonLink'
import { FOREIGN_LAW_URL } from '@/components/app/ConsentPanel'
import { cx, FieldName, Frame, Lead } from '@/components/app/ui'
import { HANDOVER_TTL_DAYS } from '@/lib/domain/handover'
import { CONTACT_ADDRESS } from './HandoverSlip'

const POINTS = ['optional', 'under16', 'whoSees', 'untilHandover', 'handover', 'ai', 'abroad', 'contact'] as const
// 紙で渡したときにも開けるように、アドレスを文字でも出す
const PRIVACY_ADDRESS = 'https://app.samasama.site/privacy'

const BODY = 'text-body leading-[1.7] text-pretty text-ink-soft'

function Address({ children }: { children: string }) {
  return <span className="break-all text-note text-mist">{children}</span>
}

export function ProxyExplanation() {
  const t = useTranslations('support.proxy.explain')
  return (
    <div data-side="consult" data-print-only>
      <Frame title={t('title')}>
        <Lead>{t('lead')}</Lead>
        <ul className="m-0 flex list-none flex-col divide-y divide-line border-t border-line p-0">
          {POINTS.map((key) => (
            <li key={key} className="flex break-inside-avoid flex-col gap-1 py-4">
              <FieldName>{t(`${key}.title`)}</FieldName>
              <span className={BODY}>{t(`${key}.body`, { days: HANDOVER_TTL_DAYS })}</span>
              {key === 'whoSees' && (
                <>
                  <ul className={cx('m-0 pl-6', BODY)}>
                    {(['org', 'team', 'others'] as const).map((who) => <li key={who} className="list-disc">{t(`whoSees.${who}`)}</li>)}
                  </ul>
                  <span className={BODY}>{t('whoSees.shown')}</span>
                  <span className={BODY}>{t('whoSees.limited')}</span>
                </>
              )}
              {key === 'contact' && <Address>{CONTACT_ADDRESS}</Address>}
              {key === 'abroad' && (
                // 書いている途中の画面を離れないように、別のタブで開く
                <span className="flex flex-col items-start">
                  <ButtonLink href="/privacy#article-6" target="_blank" variant="quiet" className="text-left">{t('abroad.privacy')}</ButtonLink>
                  <Address>{PRIVACY_ADDRESS}</Address>
                  <ButtonAnchor href={FOREIGN_LAW_URL} target="_blank" rel="noopener noreferrer" variant="quiet" className="text-left">{t('abroad.law')}</ButtonAnchor>
                  <Address>{FOREIGN_LAW_URL}</Address>
                </span>
              )}
            </li>
          ))}
        </ul>
      </Frame>
    </div>
  )
}
