'use client'

// 支える｜手伝いの募集を編集する(#242)。応募した人がいれば、人数と締め切りだけを変えられる(支え手向け利用規約 第5条の2 1項)
import { use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { ErrorNote, Lead, Spinner } from '@/components/app/ui'
import { RecruitmentForm, teamApi, TeamPage, teamPage } from '@/components/support/recruitTeam'
import type { Applicant, RecruitmentItem } from '@/lib/server/recruitments'

function Edit({ id, rid }: { id: string; rid: string }) {
  const t = useTranslations('support.recruit')
  const router = useRouter()
  const load = useCallback(() => apiFetch<{ recruitment: RecruitmentItem; applicants: Applicant[] }>(teamApi(id, `/${rid}`)), [id, rid])
  const { data, error } = useLoad(load)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  const locked = data.applicants.some((a) => a.status !== 'CANCELLED')
  return (
    <>
      {locked && <Lead>{t('locked')}</Lead>}
      <RecruitmentForm saved={data.recruitment} locked={locked} submitText={t('save')} onSubmit={async (recruitment) => {
        await apiFetch(teamApi(id, `/${rid}`), { method: 'PATCH', json: { recruitment } })
        router.replace(teamPage(id, `/${rid}`))
      }} />
    </>
  )
}

export default function EditRecruitmentPage({ params }: { params: Promise<{ id: string; rid: string }> }) {
  const { id, rid } = use(params)
  const t = useTranslations('support.recruit')
  return <TeamPage back={{ href: teamPage(id, `/${rid}`), text: t('team.applicants') }} title={t('team.edit')}><Edit id={id} rid={rid} /></TeamPage>
}
