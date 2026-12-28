'use client'

// 支える｜自分が応募した手伝いの募集(#242)。新しい順
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { ErrorNote, Heading, Lead, Rows, Spinner } from '@/components/app/ui'
import { BackLink, LinkRow } from '@/components/support/formParts'
import { useWhenText } from '@/components/support/recruit'
import type { ApplicationView } from '@/lib/domain/recruitment'
import type { RecruitmentItem } from '@/lib/server/recruitments'

type Mine = { id: string; view: ApplicationView } & Pick<RecruitmentItem, 'title' | 'organizationName' | 'dateKind' | 'heldOn' | 'startsAt' | 'endsAt'>
const load = () => apiFetch<{ applications: Mine[] }>('/api/support/recruit-applications')

function Applications() {
  const t = useTranslations('support.recruit')
  const whenText = useWhenText()
  const { data, error } = useLoad(load)
  if (!data) return error ? <ErrorNote>{t('loadFailed')}</ErrorNote> : <Spinner />
  if (data.applications.length === 0) return <Lead>{t('mine.none')}</Lead>
  return (
    <Rows>
      {data.applications.map((a) => (
        <LinkRow key={a.id} href={`/support/applications/${a.id}`} note={<span className="flex flex-col"><span>{whenText(a)}</span><span>{a.organizationName}</span></span>}>
          <span className="flex flex-col"><span className="wrap-anywhere font-bold">{a.title}</span><span className={a.view === 'CONFIRMED' || a.view === 'ATTENDED' ? 'text-leaf-ink' : undefined}>{t(`view.${a.view}`)}</span></span>
        </LinkRow>
      ))}
    </Rows>
  )
}

export default function ApplicationsPage() {
  const t = useTranslations('support.recruit')
  const tJoin = useTranslations('support.join')
  return <RequireMe>{() => <AppFrame tone="support"><div className="flex flex-col gap-2"><BackLink href="/support">{tJoin('toSupportHome')}</BackLink><Heading>{t('mine.title')}</Heading></div><Applications /></AppFrame>}</RequireMe>
}
