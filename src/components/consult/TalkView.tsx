'use client'

// やりとり(相談する側のタブ)。支え手と一緒に進めている相談を、こちらが返す番のものから並べる(画面の見直し 所見 2)。
// まだないときは、ここで何をするかと相談を書く入口、支援の現場からの記事を出す(#177)
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch } from '@/lib/client/api'
import { AppFrame } from '@/components/app/AppShell'
import { RequireMe } from '@/components/app/RequireMe'
import { Frame, Heading, Spinner } from '@/components/app/ui'
import { LockedCases } from '@/components/consult/LockedCases'
import { useMyCaseTitle, type MyCaseItem } from '@/components/consult/MyCases'
import { TalkRow } from '@/components/thread/TalkRow'
import { consulteeTurn, sortTalks } from '@/lib/domain/talk'
import { EmptyTalk, type EmptyStateNews } from '@/components/consult/EmptyStates'

function TalkList({ items }: { items: MyCaseItem[] }) {
  const titleOf = useMyCaseTitle()
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
      {items.map((c) => (
        <TalkRow key={c.id} href={`/cases/${c.id}`} title={titleOf(c)} sub={c.subjectName} last={c.lastMessage} viewer="CONSULTEE" resolved={c.status === 'RESOLVED'} mark={false} />
      ))}
    </ul>
  )
}

export function TalkView({ interview }: { interview: EmptyStateNews | null }) {
  const t = useTranslations('consult.talk')
  const [items, setItems] = useState<MyCaseItem[] | null>(null)
  useEffect(() => {
    apiFetch<{ cases: MyCaseItem[] }>('/api/cases')
      .then((d) => setItems(sortTalks(d.cases.filter((c) => c.status === 'MATCHED' || c.status === 'RESOLVED'), 'CONSULTEE')))
      .catch(() => setItems([]))
  }, [])
  const isDue = (c: MyCaseItem) => consulteeTurn(c) !== null
  const readable = (items ?? []).filter((c) => c.locked === null)
  const due = readable.filter(isDue)
  const rest = readable.filter((c) => !isDue(c))
  return (
    <RequireMe>
      {() => (
        <AppFrame>
          <Heading>{t('title')}</Heading>
          {items === null && <Spinner />}
          {items !== null && items.length === 0 && <EmptyTalk interview={interview} />}
          {/* こちらが返す番のものを黄色の枠に、ほかを次の枠に分ける(#219、2026-12-23 代表) */}
          {due.length > 0 && <Frame kind="turn" title={t('due', { count: due.length })} list><TalkList items={due} /></Frame>}
          {rest.length > 0 && <Frame title={due.length > 0 ? t('rest') : t('all')} list><TalkList items={rest} /></Frame>}
          <LockedCases items={items ?? []} />
        </AppFrame>
      )}
    </RequireMe>
  )
}
