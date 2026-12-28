'use client'

// 支える｜手伝いの参加が決まった人とのやりとり(#242)。団体の今のメンバー全員が読み書きできる
import { use } from 'react'
import { useTranslations } from 'next-intl'
import { Heading } from '@/components/app/ui'
import { useWhenText } from '@/components/support/recruit'
import { TeamPage, teamPage } from '@/components/support/recruitTeam'
import { RecruitmentThread } from '@/components/support/RecruitmentThread'

function Talk({ aid }: { aid: string }) {
  const t = useTranslations('support.recruit')
  const whenText = useWhenText()
  return (
    <RecruitmentThread applicationId={aid} header={(head) => (
      <div className="flex flex-col gap-1">
        <Heading sentence size={2} className="wrap-anywhere">{t('team.person', { name: head.name })}</Heading>
        <span className="wrap-anywhere text-body">{head.recruitment.title}</span>
        <span className="text-body text-mist">{whenText(head.recruitment)}</span>
      </div>
    )} />
  )
}

export default function TeamTalkPage({ params }: { params: Promise<{ id: string; rid: string; aid: string }> }) {
  const { id, rid, aid } = use(params)
  const t = useTranslations('support.recruit')
  return <TeamPage back={{ href: teamPage(id, `/${rid}`), text: t('team.applicants') }}><Talk aid={aid} /></TeamPage>
}
