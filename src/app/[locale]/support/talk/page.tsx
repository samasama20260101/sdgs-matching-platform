'use client'

// 支える｜やりとり: その立場で関わっている相談を、こちらが返す番のものから並べる(画面の見直し 所見 2)。手伝いの募集のやりとり(#242)は、あれば下に分けて出す
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { ErrorNote, Heading, Rows, SectionLabel, Spinner } from '@/components/app/ui'
import { useReadyMe } from '@/components/app/SessionProvider'
import { TalkRow } from '@/components/thread/TalkRow'
import { sortTalks } from '@/lib/domain/talk'
import { FacePicker, useFace, type FaceOption } from '@/components/support/useFace'
import { supportCaseHref } from '@/components/support/CaseRow'
import { useSupportCaseTitle } from '@/components/support/caseText'
import { teamPage } from '@/components/support/recruitTeam'
import type { TalkItem } from '@/lib/server/recruitmentThread'
import type { SupportCaseItem } from '@/lib/server/supportCases'

// 手伝いの募集のやりとり。立場が替わったら key で作り直す。1 件もなければ何も出さない。
// 募集を閉じている環境(open = false)では、応募した本人にだけ出す。読めなかったときは、応募したことのない人にも誤りが見えないように、何も出さない
function RecruitmentTalks({ face, open }: { face: FaceOption; open: boolean }) {
  const t = useTranslations('support.recruit')
  const [talks, setTalks] = useState<TalkItem[] | 'FAILED'>([])
  useEffect(() => {
    apiFetch<{ talks: TalkItem[] }>(`/api/support/recruit-applications/talks?face=${encodeURIComponent(face.key)}`).then((d) => setTalks(d.talks)).catch(() => setTalks('FAILED'))
  }, [face.key])
  if (talks === 'FAILED') return open ? <ErrorNote>{t('talk.listFailed')}</ErrorNote> : null
  if (talks.length === 0) return null
  return (
    <section className="flex flex-col gap-4">
      <SectionLabel>{t('title')}</SectionLabel>
      <Rows>{talks.map((r) => {
        const name = face.organizationId ? t('team.person', { name: r.name }) : r.name
        return (
          <TalkRow key={r.id} href={face.organizationId ? teamPage(face.organizationId, `/${r.recruitmentId}/applications/${r.id}`) : `/support/applications/${r.id}`} title={r.title} sub={name} viewer="SUPPORTER" mark={r.waiting}
            last={{ at: r.last.at, preview: r.last.preview, side: r.last.own ? 'SUPPORTER' : 'CONSULTEE', mine: r.last.mine, senderName: r.last.own ? t('talk.colleague') : name, senderWithdrawn: false, individual: false }} />
        )
      })}</Rows>
    </section>
  )
}

function Talk() {
  const t = useTranslations('support.talk')
  const titleOf = useSupportCaseTitle()
  const { options, current, choose } = useFace()
  const [items, setItems] = useState<SupportCaseItem[] | null>(null)
  const faceKey = current?.key ?? null
  const recruitmentsOpen = useReadyMe()?.recruitmentsOpen === true
  useEffect(() => {
    if (!faceKey) return
    apiFetch<{ cases: SupportCaseItem[] }>(`/api/support/involved?face=${encodeURIComponent(faceKey)}`).then((d) => setItems(sortTalks(d.cases.filter((c) => !c.locked), 'SUPPORTER'))).catch(() => setItems([]))
  }, [faceKey])
  return (
    <>
      <FacePicker options={options} current={current} onChoose={choose} />
      <Heading>{t('title')}</Heading>
      {current && !items && <Spinner />}
      {items && items.length === 0 && <p className="m-0 text-body text-mist">{t('empty')}</p>}
      {items && items.length > 0 && <Rows>{items.map((c) => (
        <TalkRow key={c.id} href={supportCaseHref(c, current?.key ?? '')} title={titleOf(c)} sub={c.subjectName} last={c.lastMessage} viewer="SUPPORTER" resolved={c.status === 'RESOLVED'} titleOnly={c.consulteeWithdrawn} />
      ))}</Rows>}
      {current && (current.kind === 'INDIVIDUAL' || (recruitmentsOpen && current.vetted)) && <RecruitmentTalks key={current.key} face={current} open={recruitmentsOpen} />}
    </>
  )
}

export default function SupportTalkPage() {
  return <RequireMe>{() => <AppFrame tone="support"><Talk /></AppFrame>}</RequireMe>
}
