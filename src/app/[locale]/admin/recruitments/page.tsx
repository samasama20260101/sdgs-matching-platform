'use client'

// 運営｜手伝いの募集(#242)。支援団体が出した募集を新しい順に見て、規約に反する物を止める(利用規約 第4条6項・第6条・第7条1項)。
// 応募した人の名前と、団体に伝えた内容は出さない(プライバシーポリシー 第10条・第11条1項。API も返さない)
import { useCallback, useState } from 'react'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { jstTime } from '@/lib/domain/jstDate'
import { AdminShell } from '@/components/admin/AdminShell'
import { ButtonLink } from '@/components/app/ButtonLink'
import { useReadyMe } from '@/components/app/SessionProvider'
import { AdminItem, AdminList, Details, Inset } from '@/components/admin/parts'
import { Button, ErrorNote, Lead, Spinner, TextArea } from '@/components/app/ui'
import { STOP_REASON_MAX } from '@/lib/domain/recruitment'
import type { RecruitmentItem } from '@/lib/server/recruitments'

type Item = RecruitmentItem & { waiting: number }
type Page = { recruitments: Item[]; nextOffset: number | null }
const PHASE = { OPEN: '募集中', FULL: '満員', CLOSED: '締め切り', FINISHED: '終了', CANCELLED: '中止' } as const
const day = (v: string) => v.replaceAll('-', '/')

function Recruitment({ r, onStopped }: { r: Item; onStopped: () => Promise<void> }) {
  const [reason, setReason] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stop = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/recruitments/${r.id}`, { method: 'PATCH', json: { action: 'STOP', reason } })
      setReason(null)
      await onStopped()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'FINISHED' ? 'この募集は、すでに中止になったか終了しています。画面を開き直してください。' : '募集を停止できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }
  const running = r.phase !== 'CANCELLED' && r.phase !== 'FINISHED'
  return (
    <AdminItem
      title={r.title}
      facts={<><span>{PHASE[r.phase]}</span><span>{r.organizationName}</span><span>{jstTime(r.createdAt)} 掲載</span></>}
      error={error}
      side={!running ? undefined : reason === null ? <Button variant="danger" onClick={() => setReason('')}>この募集を停止する</Button> : (
        <Inset title="募集を停止する">
          <Lead>停止すると元に戻せません。応募した人には、募集の中止として伝わります。アプリで確認できるほか、メールの通知をオンにしている人にはメールも届きます。</Lead>
          <TextArea compact label="理由(運営の記録にだけ残ります)" maxLength={STOP_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="grid grid-cols-2 gap-4">
            <Button variant="outline" disabled={busy} onClick={() => setReason(null)}>戻る</Button>
            <Button variant="danger" disabled={busy || reason.trim() === ''} onClick={() => void stop()}>停止する</Button>
          </div>
        </Inset>
      )}
    >
      <p className="m-0 whitespace-pre-wrap break-words text-body leading-[1.8]">{r.body}</p>
      <Details rows={[
        ['日時', r.dateKind === 'UNTIL' ? `${day(r.heldOn)} まで` : `${day(r.heldOn)} ${r.startsAt}〜${r.endsAt}`],
        ['場所', [r.regionName?.local, r.place, r.remoteOk && '離れた場所からできる'].filter(Boolean).join(' ')],
        ['人数', `定員 ${r.capacity}人・決定 ${r.taken}人・返事待ち ${r.waiting}人`],
        ['応募の締め切り', day(r.applyBy)],
        ['交通費や謝礼', r.payment ?? '支給なし'],
        ['保険', r.insurance === 'COVERED' ? '参加者も対象の保険に加入している' : '保険には加入していない'],
      ]} />
    </AdminItem>
  )
}

function List() {
  const [offset, setOffset] = useState(0)
  const load = useCallback(() => apiFetch<Page>(`/api/admin/recruitments?offset=${offset}`), [offset])
  const { data, error, reload } = useLoad(load)
  if (!data) return error ? <ErrorNote>読み込めませんでした。画面を開き直してください。</ErrorNote> : <Spinner />
  return (
    <>
      {data.recruitments.length === 0 ? <Lead>募集はありません。</Lead> : <div className="pt-6"><AdminList>{data.recruitments.map((r) => <Recruitment key={r.id} r={r} onStopped={reload} />)}</AdminList></div>}
      <div className="flex gap-4">
        {offset > 0 && <Button variant="outline" onClick={() => setOffset(Math.max(0, offset - 50))}>新しい募集</Button>}
        {data.nextOffset !== null && <Button variant="outline" onClick={() => setOffset(data.nextOffset!)}>前の募集</Button>}
      </div>
    </>
  )
}

// 入口を閉じているあいだは、一覧を読みにいかない(API は 403 を返す)
function Gate() {
  if (useReadyMe()?.recruitmentsOpen) return <List />
  return <><Lead>手伝いの募集は準備中です。</Lead><ButtonLink href="/admin" variant="outline" className="self-start">運営のホームへ</ButtonLink></>
}

export default function AdminRecruitmentsPage() {
  return <AdminShell title="手伝いの募集" tip="応募した人の名前と応募の内容は、この画面には表示されません。"><Gate /></AdminShell>
}
