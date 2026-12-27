'use client'

// 運営｜お知らせを公開する(#241、2026-12-25 に承認された画面の案)。メールでも送るかを選び、自分あてに試してから公開する。
// 同じお知らせのメールは 1 回だけ。途中で止まったら、もう一度押すと続きから送る(送った人には届かない)
import { useCallback, useState } from 'react'
import { ApiError, apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { jstDay } from '@/lib/domain/jstDate'
import type { NewsMailAudience } from '@/lib/domain/newsMail'
import type { NewsMailing } from '@/lib/server/newsMail'
import { NEWS_TO_ALL } from '@/lib/server/buttonEmail'
import { FOOTER, SUBJECT } from '@/lib/server/noticeEmail'
import { Button, choiceOff, choiceOn, cx, ErrorNote, Heading, Spinner } from '@/components/app/ui'

type Choice = 'NONE' | NewsMailAudience
type MailInfo = { counts: Record<NewsMailAudience, number>; mailing: NewsMailing | null; testOnly: boolean }

const CHOICES: readonly { key: Choice; title: string; note: string }[] = [
  { key: 'NONE', title: '送らない', note: 'アプリのお知らせに出すだけ' },
  { key: 'OPTED_IN', title: 'メールを受け取る設定の人に送る', note: '機能の追加や休止など、サービスの重要な変更のとき' },
  { key: 'ALL', title: 'メールアドレスを登録している全員に送る', note: '利用規約やプライバシーポリシーを変えるとき。メールをオフにしている人にも届きます' },
]
const FOOTER_JA: Record<NewsMailAudience, string> = { OPTED_IN: FOOTER.ja, ALL: NEWS_TO_ALL.ja }

export function mailResultText(m: NewsMailing): string {
  return [
    `${m.sent}人にメールを送りました。`,
    m.pending > 0 && `まだ送れていない${m.pending}人には、朝8時から夜8時まで1時間ごとに、自動で続きを送ります。1日に送れる数の上限に達したときは、残りの人に翌日送ります。`,
    m.uncertain > 0 && `ほかに、メールが届いたか分からない人が${m.uncertain}人います。同じメールが2通届くのを防ぐため、送り直しはしません。`,
    m.pending + m.uncertain > 0 && '操作は要りません。',
  ].filter(Boolean).join('')
}

// published: 公開は済んだが、メールをまだ送っていない(公開のあとに失敗したとき)
export function NewsPublishPanel({ post, published, publish, publishError, onBack, onDone }: {
  post: { id: string; title: string; body: string }
  published: boolean
  publish: () => Promise<boolean>
  publishError: string | null
  onBack: () => void
  onDone: (mailResult: string | null) => void
}) {
  const load = useCallback(() => apiFetch<MailInfo>(`/api/admin/news/${post.id}/mail`), [post.id])
  const { data: info, error: loadError } = useLoad(load)
  const [choice, setChoice] = useState<Choice>('NONE')
  const [busy, setBusy] = useState<'test' | 'publish' | null>(null)
  const [tested, setTested] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<NewsMailing | null>(null)

  const already = info?.mailing ?? null
  const audience = choice === 'NONE' || already ? null : choice
  const count = audience && info ? info.counts[audience] : 0
  const messageOf = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

  const test = async () => {
    if (!audience) return
    setBusy('test')
    setError(null)
    setTested(null)
    try {
      const { to } = await apiFetch<{ to: string }>(`/api/admin/news/${post.id}/mail-test`, { method: 'POST', json: { audience } })
      setTested(to)
    } catch (e) {
      setError(messageOf(e, '試しのメールを送れませんでした。もう一度「自分あてに試しに送る」を押してください'))
    } finally {
      setBusy(null)
    }
  }

  // まだの人がいなくなるか、進まなくなる(1 日に送れる数の上限など)まで、続けて呼ぶ
  const sendAll = async (to: NewsMailAudience): Promise<NewsMailing> => {
    let done = -1
    for (;;) {
      const { mailing } = await apiFetch<{ mailing: NewsMailing }>(`/api/admin/news/${post.id}/mail`, { method: 'POST', json: { audience: to } })
      setProgress(mailing)
      if (mailing.pending === 0 || mailing.sent + mailing.uncertain <= done) return mailing
      done = mailing.sent + mailing.uncertain
    }
  }

  const go = async () => {
    setBusy('publish')
    setError(null)
    if (!published && !(await publish())) {
      setBusy(null)
      return
    }
    try {
      onDone(audience ? mailResultText(await sendAll(audience)) : null)
    } catch (e) {
      console.error(e)
      // 409・503 は、送れない理由をサーバーが返す。ほかは途中で止まったとき
      setError(e instanceof ApiError && (e.status === 409 || e.status === 503) ? e.message : `お知らせは公開できましたが、メールの送信が途中で止まりました。送る相手は全部で${count}人です。「メールを送る」を押すと、まだ送っていない人にだけ送ります。`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="お知らせを公開する" className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Heading level={2}>お知らせを公開する</Heading>
        <p className="m-0 text-body text-mist wrap-anywhere">{post.title}</p>
      </div>
      {loadError ? <ErrorNote>送る人数を読めませんでした。戻って、もう一度お試しください</ErrorNote> : !info ? <Spinner /> : (
        <>
          {already ? (
            <p className="m-0 leading-[1.7]">このお知らせのメールは、{jstDay(already.createdAt)}に送りました。もう一度公開しても、メールは送られません。</p>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-8 desk:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <fieldset disabled={busy !== null} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="p-0 pb-2 text-lead font-bold">メールでも送りますか</legend>
                {CHOICES.filter((c) => !published || c.key !== 'NONE').map((c) => (
                  <label key={c.key} className={cx('flex min-h-[48px] cursor-pointer gap-4 rounded-tool px-4 py-2', choice === c.key ? choiceOn : choiceOff)}>
                    <input type="radio" name="news-mail-to" checked={choice === c.key} onChange={() => { setChoice(c.key); setTested(null); setError(null) }} className="mt-1 h-5 w-5 shrink-0 accent-night" />
                    <span className="flex flex-col">
                      <span className="font-bold">{c.title}</span>
                      <span className="text-mist">{c.note}</span>
                    </span>
                  </label>
                ))}
                {audience && <p className="m-0 pt-2 text-lead">送る人数: <strong>{count}人</strong></p>}
                {audience && info.testOnly && <p className="m-0 text-note text-mist">これはテスト用の画面です。メールはテスト用に決めた宛先にだけ届き、登録している人には届きません。</p>}
              </fieldset>
              {audience && (
                <section aria-label="届くメール" className="flex min-w-0 flex-col gap-4 self-start rounded-tool border border-line-strong p-4">
                  <span className="text-note text-mist">届くメール</span>
                  <p className="m-0 border-b border-line pb-4 text-lead font-bold">{SUBJECT.ja}</p>
                  <p className="m-0 font-bold wrap-anywhere">{post.title}</p>
                  {post.body && (
                    <p className="m-0 max-h-[24rem] overflow-y-auto whitespace-pre-wrap leading-[1.7] wrap-anywhere">
                      {post.body.split(/^(## +.*)$/m).map((s, i) => (i % 2 === 1 ? <b key={i}>{s.replace(/^## +/, '')}</b> : s))}
                    </p>
                  )}
                  {/* 見た目だけ。押しても開かない */}
                  <span className="flex min-h-[48px] items-center justify-center rounded-tool bg-night px-4 font-bold text-white">お知らせを読む</span>
                  <p className="m-0 border-t border-line pt-4 text-note text-mist">{FOOTER_JA[audience]}</p>
                </section>
              )}
            </div>
          )}
          {audience && <p className="m-0 rounded-tool bg-coral-soft px-4 py-2 leading-[1.7] text-coral-ink">送ったメールは取り消せません。先に自分あてに送って、文面を確かめてください。</p>}
          <div role="status" aria-live="polite" className="empty:hidden">
            {busy === 'publish' && progress ? <p className="m-0">メールを送っています…({progress.sent + progress.uncertain} / {progress.sent + progress.uncertain + progress.pending}人)</p>
              : tested && <p className="m-0 text-leaf-ink">{tested} に送りました。{!published && 'メールの「お知らせを読む」は、公開するまで開けません。'}</p>}
          </div>
          <ErrorNote>{error ?? publishError}</ErrorNote>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {audience && <Button variant="outline" onClick={test} disabled={busy !== null}>{busy === 'test' ? '送っています…' : '自分あてに試しに送る'}</Button>}
            {!(published && !audience) && (
              <Button onClick={go} disabled={busy !== null || (audience !== null && count === 0)} aria-busy={busy === 'publish'}>
                {busy === 'publish' ? (audience ? '送っています…' : '公開しています…') : published ? 'メールを送る' : audience ? '公開して、メールを送る' : '公開する'}
              </Button>
            )}
            <Button variant="quiet" onClick={onBack} disabled={busy !== null}>戻る</Button>
          </div>
        </>
      )}
    </section>
  )
}
