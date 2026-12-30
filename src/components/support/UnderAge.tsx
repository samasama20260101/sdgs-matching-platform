'use client'

// 18歳未満の人が、支え手になる・コーディネーターの申し込みを開いたときに出す
import { useTranslations } from 'next-intl'
import { Heading, Lead } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'

export function UnderAge() {
  const t = useTranslations('support.join')
  return (
    <section className="flex flex-col items-start gap-2 border-t border-line pt-6">
      <Heading level={2} size={3}>{t('underAgeTitle')}</Heading>
      <Lead>{t('underAgeBody')}</Lead>
      <ButtonLink href="/me" variant="quiet" className="text-left">{t('underAgeFix')}</ButtonLink>
    </section>
  )
}
