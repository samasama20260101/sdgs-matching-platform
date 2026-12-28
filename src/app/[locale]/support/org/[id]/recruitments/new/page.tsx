'use client'

// 支える｜手伝いの募集を出す(#242)。支援団体の管理者だけ(API が断る)。都道府県のはじめの値は、団体の活動地域が 1 つだけならその地域
import { use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { useSubmission } from '@/lib/client/submission'
import { useLoad } from '@/lib/client/useLoad'
import { ErrorNote, Spinner } from '@/components/app/ui'
import { RecruitmentForm, teamApi, TeamPage, teamPage } from '@/components/support/recruitTeam'

function New({ id }: { id: string }) {
  const t = useTranslations('support.recruit')
  const router = useRouter()
  const submission = useSubmission()
  const load = useCallback(() => apiFetch<{ areas: { country: string; nationwide: boolean; regionCodes: string[] } }>(`/api/support/orgs/${id}`), [id])
  const { data, error } = useLoad(load)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  const { country, nationwide, regionCodes } = data.areas
  return (
    <RecruitmentForm
      submitText={t('post')}
      regionCode={country === 'JP' && !nationwide && regionCodes.length === 1 ? regionCodes[0] : ''}
      onSubmit={async (input) => {
        const saved = await submission((submissionId) => apiFetch<{ id: string }>(teamApi(id), { method: 'POST', json: input, submissionId }))
        router.replace(teamPage(id, `/${saved.id}`))
      }}
    />
  )
}

export default function NewRecruitmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations('support.recruit')
  return <TeamPage back={{ href: teamPage(id), text: t('title') }} title={t('post')}><New id={id} /></TeamPage>
}
