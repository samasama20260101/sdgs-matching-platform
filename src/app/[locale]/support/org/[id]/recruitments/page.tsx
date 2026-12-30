'use client'

// 支える｜支援団体が出した手伝いの募集(#242)。見られるのは団体のメンバー、出せるのは管理者
import { use, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { ButtonLink } from '@/components/app/ButtonLink'
import { ErrorNote, Lead, Rows, Spinner } from '@/components/app/ui'
import { LinkRow } from '@/components/support/formParts'
import { useWhenText } from '@/components/support/recruit'
import { teamApi, TeamPage, teamPage } from '@/components/support/recruitTeam'
import type { RecruitmentItem } from '@/lib/server/recruitments'

type Item = Pick<RecruitmentItem, 'id' | 'title' | 'dateKind' | 'heldOn' | 'startsAt' | 'endsAt' | 'capacity' | 'phase' | 'taken'> & { waiting: number; unsettled: number }

function List({ id }: { id: string }) {
  const t = useTranslations('support.recruit')
  const whenText = useWhenText()
  const load = useCallback(() => apiFetch<{ canManage: boolean; recruitments: Item[] }>(teamApi(id)), [id])
  const { data, error } = useLoad(load)
  if (!data) return error ? <ErrorNote>{error instanceof ApiError && error.code === 'NOT_LISTED' ? t('errors.NOT_LISTED') : t('loadFailed')}</ErrorNote> : <Spinner />
  return (
    <>
      {data.canManage && <ButtonLink href={teamPage(id, '/new')}>{t('post')}</ButtonLink>}
      {data.recruitments.length === 0 ? <Lead>{t('team.none')}</Lead> : (
        <Rows>
          {data.recruitments.map((r) => (
            <LinkRow key={r.id} href={teamPage(id, `/${r.id}`)} note={<span className="flex flex-col"><span>{whenText(r)}</span><span>{t(`phase.${r.phase}`)}</span></span>}>
              <span className="flex flex-col">
                <span className="wrap-anywhere font-bold">{r.title}</span>
                <span>{t('team.summary', { waiting: r.waiting, taken: r.taken, capacity: r.capacity })}</span>
                {r.unsettled > 0 && <span className="text-coral">{t('team.unsettled', { count: r.unsettled })}</span>}
              </span>
            </LinkRow>
          ))}
        </Rows>
      )}
    </>
  )
}

export default function TeamRecruitmentsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const t = useTranslations('support.recruit')
  const tHome = useTranslations('support.home')
  return <TeamPage back={{ href: `/support/org/${id}`, text: tHome('orgPage') }} title={t('title')}><List id={id} /></TeamPage>
}
