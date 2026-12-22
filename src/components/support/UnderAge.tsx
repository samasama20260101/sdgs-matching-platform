'use client'

// 18歳未満の人が、支え手になる・コーディネーターの申し込みを開いたときに出す
import { useTranslations } from 'next-intl'
import { Link } from '@/i18n/navigation'
import { buttonClass, Heading, Lead } from '@/components/app/ui'

export function UnderAge() {
  const t = useTranslations('support.join')
  return (
    <section className="flex flex-col items-start gap-2 border-t border-line pt-6">
      <Heading level={2} size={3}>{t('underAgeTitle')}</Heading>
      <Lead>{t('underAgeBody')}</Lead>
      <Link href="/me" className={buttonClass('quiet', 'text-left')}>{t('underAgeFix')}</Link>
    </section>
  )
}
