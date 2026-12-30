'use client'

// やりとり(盤 15)。相談する側と支える側で同じ部品を使う。原文と訳を切り替えられる。
// 更新はリアルタイムの購読を使わず、画面を開いている間だけ 20 秒ごとに読み直す(operations.md §7: Realtime の直接購読はしない)。
// 読み直しは新しい分だけを取って足す(domain/thread.ts)。開いたときと訳を作ったあとは全部を取り直す
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ApiError, apiFetch } from '@/lib/client/api'
import { useSubmission } from '@/lib/client/submission'
import { useReadyMe, useSession } from '@/components/app/SessionProvider'
import { Button, cx, ErrorNote, Lead, SectionLabel } from '@/components/app/ui'
import { mergeThread, threadPollAfter } from '@/lib/domain/thread'
import { facePhotoPath, usePrivateImages } from '@/lib/client/usePrivateImages'
import { FacePhoto } from '@/components/supporters/FacePhoto'

type Message = {
  id: string
  kind: 'USER' | 'SYSTEM'
  content: string
  system: { key: string; params: Record<string, string> } | null
  mine: boolean
  side: 'CONSULTEE' | 'SUPPORTER'
  senderLabel: string
  senderWithdrawn: boolean
  senderPhotoOfferId: string | null
  originalLanguage: string | null
  translation: string | null
  createdAt: string
}

const POLL_MS = 20_000

// 相談した人が自分の画面で読むときは、「相談した人が…」でなく「あなたが…」と書く(画面の見直し 所見 6)
const SELF_SYSTEM_KEYS = new Set(['resolvedConfirmed', 'resolvedNotYet', 'cancelled'])
function systemKey(key: string, tone: 'consult' | 'support'): string {
  return tone === 'consult' && SELF_SYSTEM_KEYS.has(key) ? `systemSelf.${key}` : `system.${key}`
}

// onReplyDue: こちらが返す番かどうかを画面に伝える(やりとりが開いていて、最後の言葉が相手のもの)
export function Thread({ caseId, tone = 'consult', onReplyDue }: { caseId: string; tone?: 'consult' | 'support'; onReplyDue?: (due: boolean) => void }) {
  const t = useTranslations('consult.thread')
  const tRow = useTranslations('app.talkRow')
  const locale = useLocale()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const submitOnce = useSubmission()
  const [busy, setBusy] = useState(false)
  const [showTranslation, setShowTranslation] = useState(false)
  const [translating, setTranslating] = useState(false)
  // 訳の同意(利用規約 第5条5項)。していない人が「訳を見る」を押したら、その場で聞く
  const { refresh } = useSession()
  const consented = useReadyMe()?.translateConsent ?? false
  const [askConsent, setAskConsent] = useState(false)
  // この画面で訳を頼んだ文。書いた人が同意していない文は訳が来ないので、同じ文を何度も頼まない
  const askedRef = useRef(new Set<string>())
  const [error, setError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  // 読み直しの起点。描画のたびに変わる messages を load の依存に入れないため ref で持つ
  const messagesRef = useRef<Message[] | null>(null)

  const load = useCallback(async (mode: 'all' | 'new' = 'all') => {
    const after = mode === 'new' && messagesRef.current ? threadPollAfter(messagesRef.current) : null
    try {
      const qs = new URLSearchParams({ lang: locale })
      if (after) qs.set('after', after)
      const d = await apiFetch<{ messages: Message[]; open: boolean }>(`/api/cases/${caseId}/messages?${qs}`)
      const next = after && messagesRef.current ? mergeThread(messagesRef.current, d.messages) : d.messages
      messagesRef.current = next
      setMessages(next)
      setOpen(d.open)
    } catch (e) {
      // 開いているあいだに相談者が退会した・団体を抜けた: もう読めない相談なので、読み込んであった文も画面から外す(#224)
      if (e instanceof ApiError && e.status === 404) {
        messagesRef.current = []
        setMessages([])
        setOpen(false)
      }
      setError(t('loadFailed'))
    }
  }, [caseId, locale, t])

  useEffect(() => {
    messagesRef.current = null
    void load('all')
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load('new') }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  // 本名で書いた個人の支え手の顔写真(#178)。同じ人が続けて書いた文には、はじめの 1 つにだけ出す
  const images = usePrivateImages((messages ?? []).flatMap((m) => (m.senderPhotoOfferId ? [facePhotoPath(caseId, m.senderPhotoOfferId)] : [])))
  const faceOf = (i: number) => {
    const photo = messages?.[i].senderPhotoOfferId
    return photo && messages[i - 1]?.senderPhotoOfferId !== photo ? images.get(facePhotoPath(caseId, photo)) : undefined
  }

  const lastSpoken = messages?.findLast((m) => m.kind === 'USER')
  const replyDue = open && lastSpoken !== undefined && !lastSpoken.mine
  useEffect(() => { onReplyDue?.(replyDue) }, [replyDue, onReplyDue])

  const send = async () => {
    const content = draft.trim()
    if (!content) return
    setBusy(true)
    setError(null)
    try {
      await submitOnce((submissionId) => apiFetch(`/api/cases/${caseId}/messages`, { method: 'POST', submissionId, json: { content } }))
      setDraft('')
      await load('new')
      // 送った文と入力欄の両方が見える所へ
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } catch {
      setError(t('sendFailed'))
    } finally {
      setBusy(false)
    }
  }

  const isForeign = (m: Message) => m.kind === 'USER' && !m.mine && m.originalLanguage !== null && m.originalLanguage !== locale
  const translate = async () => {
    const todo = (messages ?? []).filter((m) => isForeign(m) && !m.translation && !askedRef.current.has(m.id))
    setTranslating(true)
    setError(null)
    try {
      if (todo.length > 0) {
        await apiFetch(`/api/cases/${caseId}/messages/translate`, { method: 'POST', json: { lang: locale } })
        todo.forEach((m) => askedRef.current.add(m.id))
        await load('all')
      }
      setShowTranslation(true)
    } catch {
      setError(t('translateFailed'))
    } finally {
      setTranslating(false)
    }
  }
  const agreeAndTranslate = async () => {
    setTranslating(true)
    setError(null)
    try {
      await apiFetch('/api/me/translate-consent', { method: 'PUT', json: { agree: true } })
      await refresh()
      setAskConsent(false)
      await translate()
    } catch {
      setTranslating(false)
      setError(t('translateFailed'))
    }
  }

  if (messages === null) return null
  const foreign = messages.some(isForeign)
  const translated = consented && showTranslation

  return (
    <section aria-label={t('label')} className="flex flex-col gap-2">
      {foreign && !askConsent && (
        <div className="flex flex-col items-end">
          <Button tone={tone} variant="quiet" disabled={translating} onClick={() => { if (translated) setShowTranslation(false); else if (consented) void translate(); else setAskConsent(true) }}>
            {translated ? t('showOriginal') : t('translate')}
          </Button>
          {consented && !translated && <p className="m-0 text-note leading-[1.7] text-mist">{t('translateNote')}</p>}
        </div>
      )}
      {foreign && askConsent && (
        <div className="flex flex-col gap-4 rounded-tool bg-kinari p-4">
          <SectionLabel>{t('consentTitle')}</SectionLabel>
          <Lead>{t('consentBody')}</Lead>
          <div className="flex flex-wrap gap-2">
            <Button tone={tone} disabled={translating} className="flex-auto" onClick={() => void agreeAndTranslate()}>{t('consentYes')}</Button>
            <Button tone={tone} variant="outline" className="flex-auto" onClick={() => setAskConsent(false)}>{t('consentNo')}</Button>
          </div>
        </div>
      )}
      {messages.length === 0 && <p className="m-0 text-body text-mist">{t('empty')}</p>}
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {messages.map((m, i) => m.kind === 'SYSTEM' ? (
          <li key={m.id} className="self-center py-2 text-center text-note text-mist">
            {m.system ? t(systemKey(m.system.key, tone), m.system.params) : ''}
          </li>
        ) : (
          <li key={m.id} className={cx('flex max-w-[85%] flex-col gap-1', m.mine ? 'self-end items-end' : 'self-start')}>
            {!m.mine && <span className="flex items-center gap-2 text-note text-mist"><FacePhoto src={faceOf(i)} size="sm" />{[m.senderLabel, m.senderWithdrawn && tRow('formerUser')].filter(Boolean).join(' ')}</span>}
            <span className={cx('whitespace-pre-wrap break-words rounded-tool px-4 py-2 text-body leading-[1.7]', m.mine ? 'bg-heat-1' : 'border border-line bg-paper')}>
              {translated && m.translation && !m.mine ? m.translation : m.content}
            </span>
            {translated && isForeign(m) && <span className="text-note text-mist">{m.translation ? t('translated') : t('noTranslation')}</span>}
          </li>
        ))}
      </ol>
      <div ref={endRef} />
      <ErrorNote>{error}</ErrorNote>
      {/* 入力欄は最後の文のすぐ下に置き、画面の下に張り付けない(張り付けると、開いた直後や訳を出したときに、いちばん新しい文に重なる) */}
      {open ? (
        <div className="flex items-end gap-2 rounded-tool border border-line-strong bg-paper p-2">
          <label className="sr-only" htmlFor={`compose-${caseId}`}>{t('message')}</label>
          <textarea
            id={`compose-${caseId}`}
            value={draft}
            maxLength={2000}
            rows={2}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('message')}
            className="min-h-[48px] flex-1 resize-none rounded-tool px-2 py-2 text-lead outline-none"
          />
          <Button tone={tone} variant="night" disabled={busy || !draft.trim()} onClick={() => void send()} className="min-h-[44px] px-4 text-body">{t('send')}</Button>
        </div>
      ) : (
        <p className="m-0 text-note text-mist">{t('closed')}</p>
      )}
    </section>
  )
}
