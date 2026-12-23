'use client'

// 支える｜やりとり: その立場で関わっている相談を、こちらが返す番のものから並べる(画面の見直し 所見 2)
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Heading, Rows, Spinner } from '@/components/app/ui'
import { TalkRow } from '@/components/thread/TalkRow'
import { sortTalks } from '@/lib/domain/talk'
import { FacePicker, useFace } from '@/components/support/useFace'
import { supportCaseHref } from '@/components/support/CaseRow'
import { useSupportCaseTitle } from '@/components/support/caseText'
import type { SupportCaseItem } from '@/lib/server/supportCases'

function Talk() {
  const t = useTranslations('support.talk')
  const titleOf = useSupportCaseTitle()
  const { options, current, choose } = useFace()
  const [items, setItems] = useState<SupportCaseItem[] | null>(null)
  const faceKey = current?.key ?? null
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
    </>
  )
}

export default function SupportTalkPage() {
  return <RequireMe>{() => <AppFrame tone="support"><Talk /></AppFrame>}</RequireMe>
}
