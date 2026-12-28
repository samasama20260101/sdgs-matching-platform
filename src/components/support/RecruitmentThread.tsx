'use client'

// 手伝いの参加が決まった人と、募集した団体のやりとり(#242)。両方の側で同じ部品を使う。
// 相談のやりとり(components/thread/Thread.tsx)とは分ける: 翻訳・返事の目安・相談の状態がなく、読む API も表も別(通信の秘密)。
// 画面を開いているあいだだけ、20 秒ごとに新しい分を読み足す
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ApiError, apiFetch } from '@/lib/client/api'
import { useSubmission } from '@/lib/client/submission'
import { useReadyMe } from '@/components/app/SessionProvider'
import { ButtonLink } from '@/components/app/ButtonLink'
import { Button, cx, ErrorNote, Spinner } from '@/components/app/ui'
import { messageTime } from '@/components/thread/TalkRow'
import { RECRUITMENT_MESSAGE_MAX } from '@/lib/domain/recruitment'
import { mergeThread, threadPollAfter } from '@/lib/domain/thread'
import type { RecruitmentItem } from '@/lib/server/recruitments'
import type { TalkMessage } from '@/lib/server/recruitmentThread'

export type TalkHead = { name: string; recruitment: Pick<RecruitmentItem, 'id' | 'title' | 'dateKind' | 'heldOn' | 'startsAt' | 'endsAt'> }
type Loaded = TalkHead & { open: boolean; messages: TalkMessage[] }
const POLL_MS = 20_000

// header: 相手の名前と募集を上に出す画面(団体の側)で渡す
export function RecruitmentThread({ applicationId, header }: { applicationId: string; header?: (head: TalkHead) => ReactNode }) {
  const t = useTranslations('support.recruit.talk')
  const locale = useLocale()
  const me = useReadyMe()
  const agreed = me?.consentsUpToDate === true && me.supporterConsentUpToDate
  const path = `/api/support/recruit-applications/${applicationId}/messages`
  const [data, setData] = useState<Loaded | null>(null)
  const [gone, setGone] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitOnce = useSubmission()
  const end = useRef<HTMLDivElement | null>(null)
  // 読み足しの起点。描くたびに変わる data を load の依存に入れない
  const loaded = useRef<TalkMessage[]>([])

  const load = useCallback(async () => {
    const after = threadPollAfter(loaded.current)
    try {
      const next = await apiFetch<Loaded>(after ? `${path}?after=${encodeURIComponent(after)}` : path)
      loaded.current = mergeThread(loaded.current, next.messages)
      setData({ ...next, messages: loaded.current })
    } catch (e) {
      // 開いているあいだに、退会・片付け・団体からの脱退があった: 読み込んであった文も画面から外す
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        loaded.current = []
        setData(null)
        setGone(true)
      } else setError(t('loadFailed'))
    }
  }, [path, t])
  useEffect(() => {
    void Promise.resolve().then(load)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const send = async () => {
    const content = draft.trim()
    if (!content) return
    setBusy(true)
    setError(null)
    try {
      await submitOnce((submissionId) => apiFetch(path, { method: 'POST', submissionId, json: { content } }))
      setDraft('')
      await load()
      end.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      setError(code === 'RATE_LIMIT' ? t('tooMany') : code === 'TALK_CLOSED' ? t('closed') : t('sendFailed'))
      if (code === 'TALK_CLOSED') await load()
    } finally {
      setBusy(false)
    }
  }

  if (gone) return <ErrorNote>{t('gone')}</ErrorNote>
  if (!data) return error ? <ErrorNote>{error}</ErrorNote> : <Spinner />
  return (
    <>
      {header?.(data)}
      <section aria-label={t('title')} className="flex flex-col gap-4">
        <p className="m-0 text-note leading-[1.7] text-mist">{t('expires')}</p>
        {data.messages.length === 0 && <p className="m-0 text-body text-mist">{t('empty')}</p>}
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          {data.messages.map((m) => (
            <li key={m.id} className={cx('flex max-w-[85%] flex-col gap-1', m.own ? 'self-end items-end' : 'self-start')}>
              {(!m.own || !m.mine) && <span className="text-note text-mist">{m.own ? t('colleague') : data.name}</span>}
              <span className={cx('whitespace-pre-wrap wrap-anywhere rounded-tool px-4 py-2 text-body leading-[1.7]', m.own ? 'bg-heat-1' : 'border border-line bg-paper')}>{m.content}</span>
              <span className="text-note tabular-nums text-mist">{messageTime(m.createdAt, locale)}</span>
            </li>
          ))}
        </ol>
        <div ref={end} />
        <ErrorNote>{error}</ErrorNote>
        {!data.open && <p className="m-0 text-note text-mist">{t(me?.recruitmentsOpen ? 'closed' : 'paused')}</p>}
        {data.open && !agreed && (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-body leading-[1.7]">{t('needConsent')}</p>
            <ButtonLink href="/support" variant="quiet">{t('toConsent')}</ButtonLink>
          </div>
        )}
        {data.open && agreed && (
          <div className="sticky bottom-20 flex items-end gap-2 rounded-tool border border-line-strong bg-paper p-2 desk:bottom-6">
            <label className="sr-only" htmlFor={`compose-${applicationId}`}>{t('message')}</label>
            <textarea id={`compose-${applicationId}`} value={draft} maxLength={RECRUITMENT_MESSAGE_MAX} rows={2} onChange={(e) => setDraft(e.target.value)} placeholder={t('message')} className="min-h-[48px] min-w-0 flex-1 resize-none rounded-tool px-2 py-2 text-lead outline-none" />
            <Button variant="night" disabled={busy || !draft.trim()} onClick={() => void send()} className="min-h-[44px] px-4 text-body">{t('send')}</Button>
          </div>
        )}
      </section>
    </>
  )
}
