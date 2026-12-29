'use client'

// サービス利用約款(コーディネーターの契約の条件)への同意。申し込みと、本契約の申し込みで使う
import { useId } from 'react'
import { useTranslations } from 'next-intl'
import { ButtonAnchor } from '@/components/app/ButtonLink'
import { CheckRow, FieldError } from '@/components/app/ui'

export function TermsCheck({ url, checked, onChange, error = null }: { url: string; checked: boolean; onChange: (v: boolean) => void; error?: string | null }) {
  const t = useTranslations('support.coordinator.terms')
  const errorId = useId()
  return (
    <div className="flex flex-col gap-2">
      <CheckRow checked={checked} onChange={onChange} errorId={error ? errorId : undefined}>{t('agree')}</CheckRow>
      <FieldError id={errorId}>{error}</FieldError>
      <ButtonAnchor href={url} target="_blank" rel="noopener noreferrer" variant="quiet" className="self-start text-left">{t('link')}</ButtonAnchor>
    </div>
  )
}
