'use client'

// 引き継ぎコードを再発行する(代理の相談)。登録した担当者と、運営の相談の画面で使う。path: 発行する API
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useSubmission } from '@/lib/client/submission'
import { Button, ErrorNote, Lead } from '@/components/app/ui'
import { HandoverSlip, type IssuedCode } from './HandoverSlip'

export function ReissueHandover({ path, onClose }: { path: string; onClose?: () => void }) {
  const t = useTranslations('support.proxy.reissue')
  const submitOnce = useSubmission()
  const [issued, setIssued] = useState<IssuedCode | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const issue = async () => {
    setBusy(true)
    setError(null)
    try {
      setIssued(await submitOnce((submissionId) => apiFetch<IssuedCode>(path, { method: 'POST', submissionId })))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(t(code === 'USED' ? 'used' : code === 'RATE_LIMIT' ? 'limited' : code === 'TEAM_ISSUED' ? 'teamIssued' : 'failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {issued ? <HandoverSlip issued={issued} /> : (
        <>
          <Lead>{t('lead')}</Lead>
          <ErrorNote>{error}</ErrorNote>
          <Button variant="night" disabled={busy} onClick={() => void issue()}>{t('submit')}</Button>
        </>
      )}
      {onClose && <Button variant="quiet" disabled={busy} className="self-center" onClick={onClose}>{t('close')}</Button>}
    </>
  )
}
