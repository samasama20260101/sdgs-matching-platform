'use client'

// サービス利用約款(コーディネーターの契約の条件)への同意。申し込みと、本契約の申し込みで使う
import { useTranslations } from 'next-intl'
import { ButtonAnchor } from '@/components/app/ButtonLink'
import { CheckRow } from '@/components/app/ui'

export function TermsCheck({ url, checked, onChange }: { url: string; checked: boolean; onChange: (v: boolean) => void }) {
  const t = useTranslations('support.coordinator.terms')
  return (
    <div className="flex flex-col gap-2">
      <CheckRow checked={checked} onChange={onChange}>{t('agree')}</CheckRow>
      <ButtonAnchor href={url} target="_blank" rel="noopener noreferrer" variant="quiet" className="self-start text-left">{t('link')}</ButtonAnchor>
    </div>
  )
}
