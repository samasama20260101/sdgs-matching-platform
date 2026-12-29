'use client'

// 社会貢献の記録の公開。「わたしの社会貢献」の切り替えと、規約の同意の画面に出す「公開を止める」
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { fetchRecordState, publishRecord, recordUrl, stopPublishing, type RecordState } from '@/lib/client/contributions'
import { useLoad } from '@/lib/client/useLoad'
import { canSupportAtAge } from '@/lib/domain/age'
import { recordPath } from '@/lib/domain/contributionRecord'
import { ButtonLink } from '@/components/app/ButtonLink'
import { useReadyMe } from '@/components/app/SessionProvider'
import { Button, ErrorNote, FieldName, Frame, Lead, Toggle } from '@/components/app/ui'
import { FoldRow } from './formParts'

// 公開する前に、公開ページに載るもの・載らないものを見せる。手伝いの回数(#242)は、記録がある人と、手伝いの募集を開けている環境の人に見せる(公開したあとに増えることを、先に知らせる)
export function PublicationContents({ helped }: { helped: boolean }) {
  const t = useTranslations('support.contrib.publication')
  const showsHelped = useReadyMe()?.recruitmentsOpen === true || helped
  const list = (title: string, items: string[]) => (
    <div className="flex flex-col gap-1">
      <FieldName>{title}</FieldName>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-body leading-[1.7] text-ink-soft">{items.map((text) => <li key={text}>{text}</li>)}</ul>
    </div>
  )
  return (
    <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
      {list(t('shown'), [t('shownCases'), t('shownThanks'), t('shownIndicators'), ...(showsHelped ? [t('shownHelped')] : [])])}
      {list(t('notShown'), [t('notShownName'), t('notShownOrganizations'), t('notShownRecords')])}
    </div>
  )
}

function PublishedUrl({ token }: { token: string }) {
  const t = useTranslations('support.contrib.publication')
  const locale = useLocale()
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const url = recordUrl(token, locale)
  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <FieldName>{t('url')}</FieldName>
      <span className="select-all break-all text-body leading-[1.7]">{url}</span>
      <Button tone="support" variant="outline" onClick={() => void copyUrl()}>{t(copy === 'copied' ? 'copied' : 'copy')}</Button>
      {copy === 'failed' && <ErrorNote>{t('copyFailed')}</ErrorNote>}
      <ButtonLink href={recordPath(token)} variant="quiet" className="self-start">{t('open')}</ButtonLink>
      <p className="m-0 text-note leading-[1.7] text-mist">{t('stopNote')}</p>
    </div>
  )
}

// 「わたしの社会貢献」の行。押すと、載るもの・載らないものと、公開の切り替えが開く。state は fetchRecordState を読んだ結果
export function PublicationRow({ state, helped }: { state: { data: RecordState | null; error: unknown }; helped: boolean }) {
  const t = useTranslations('support.contrib.publication')
  const oldEnough = canSupportAtAge(useReadyMe()?.person.age ?? null)
  const { data, error: loadError } = state
  // 切り替えたあとの番号。切り替えるまでは undefined
  const [changed, setChanged] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!data) return loadError ? <li className="py-4"><StopFrame known={false} /></li> : null
  const token = changed === undefined ? data.token : changed
  const change = async (publish: boolean) => {
    setBusy(true)
    setError(null)
    try {
      if (publish) setChanged(await publishRecord())
      else {
        await stopPublishing()
        setChanged(null)
      }
    } catch {
      setError(t(publish ? 'publishFailed' : 'stopFailed'))
    } finally {
      setBusy(false)
    }
  }
  const description = token ? t('on') : !oldEnough ? t('underAge') : data.hasRecord ? t('off') : t('offNoRecord')
  return (
    <FoldRow title={t('row')} summary={token ? t('rowOn') : oldEnough ? t('rowOff') : t('underAge')}>
      <PublicationContents helped={helped} />
      {/* 止めるのは、年齢や記録の有無によらず、いつでもできる */}
      <Toggle label={t('toggle')} description={description} checked={token !== null} disabled={busy || (token === null && (!oldEnough || !data.hasRecord))} onChange={(v) => void change(v)} />
      <ErrorNote>{error}</ErrorNote>
      {token && <PublishedUrl key={token} token={token} />}
    </FoldRow>
  )
}

// 「公開を止める」だけの枠。known = 公開中と分かっている(false は、公開しているかを確認できなかったとき。そのときも止められるようにする)
function StopFrame({ known }: { known: boolean }) {
  const t = useTranslations('support.contrib.publication')
  const [state, setState] = useState<'idle' | 'busy' | 'stopped' | 'failed'>('idle')
  const stop = async () => {
    setState('busy')
    try {
      await stopPublishing()
      setState('stopped')
    } catch {
      setState('failed')
    }
  }
  if (state === 'stopped') return <p role="status" className="m-0 text-body leading-[1.7]">{t('stopped')}</p>
  return (
    <Frame title={t(known ? 'stopTitle' : 'unknownTitle')}>
      <Lead>{t(known ? 'stopLead' : 'unknownLead')}</Lead>
      {state === 'failed' && <ErrorNote>{t(known ? 'stopFailedAgain' : 'stopFailedUnknown')}</ErrorNote>}
      <Button variant="outline" disabled={state === 'busy'} onClick={() => void stop()}>{t('stop')}</Button>
    </Frame>
  )
}

// 規約に同意し直していない人の画面に出す。同意しなくても、公開を止められるようにする。公開していない人には何も出さない
export function StopPublication() {
  const { data, error } = useLoad(fetchRecordState)
  if (!data) return error ? <StopFrame known={false} /> : null
  return data.token ? <StopFrame known /> : null
}
