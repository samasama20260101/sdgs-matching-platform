'use client'

// 運営｜団体に伝える相談。相談者が「運営から伝えてもらう」を選んだ団体に、運営が電話や問い合わせフォームで伝えて、記録する。
// Discord の知らせが届かなくても、ここに残る。相談の題と内容は出さない(「相談を開く」で開いたことを記録に残す)
import { useCallback, useState } from 'react'
import { apiFetch, ApiError } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { jstTime } from '@/lib/domain/jstDate'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList } from '@/components/admin/parts'
import { TELL_RULE, TELL_TIP } from '@/components/admin/tellCopy'
import { Button, Chip, ErrorNote, Lead, Spinner } from '@/components/app/ui'
import { ButtonLink } from '@/components/app/ButtonLink'
import { LineIcon } from '@/components/app/LineIcon'

type Referral = { id: string; caseId: string; displayId: string; askedAt: string; name: string; phone: string | null; website: string | null; unlisted?: boolean; phoneUnchecked?: boolean }

function Item({ r, onTold, onStale }: { r: Referral; onTold: (r: Referral) => Promise<void>; onStale: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tell = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/referrals/${r.id}`, { method: 'PATCH', json: { told: true } })
      await onTold(r)
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CONFLICT') await onStale()
      else setError('記録できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <AdminItem
      title={r.name}
      error={error}
      side={
        <>
          <ButtonLink href={`/admin/cases/${r.caseId}`}>相談を開く</ButtonLink>
          <Button variant="outline" disabled={busy} onClick={() => void tell()}>伝えたと記録する</Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <span>{r.displayId}</span>
        <span>{jstTime(r.askedAt)} に依頼</span>
        {r.phone && <span>電話 {r.phone}{r.phoneUnchecked && '(未確認)'}</span>}
        {r.website && <a href={r.website} target="_blank" rel="noopener noreferrer" className="text-night">サイト</a>}
        {r.unlisted && <Chip color="coral">掲載停止</Chip>}
      </div>
    </AdminItem>
  )
}

// 記録した直後の知らせ。押し間違えたら、ここで取り消す(ほかの画面に移ったあとは、相談の画面から取り消せる)
function Told({ r, onUndone }: { r: Referral; onUndone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const undo = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiFetch(`/api/admin/referrals/${r.id}`, { method: 'PATCH', json: { told: false } })
      await onUndone()
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'CASE_ENDED' ? '相談が終わったので、取り消せません。' : '取り消せませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div role="status" className="flex flex-col gap-2 rounded-tool bg-kinari px-4 py-2">
      <div className="flex flex-wrap items-center gap-x-6">
        <span className="flex items-center gap-2 text-leaf-ink"><LineIcon name="check" size={20} className="shrink-0" />「{r.name}」に伝えたと記録しました。</span>
        <Button variant="quiet" disabled={busy} onClick={() => void undo()}>記録を取り消す</Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </div>
  )
}

// onChanged: 記録が変わって読み直したとき(左の一覧の件数を数え直す)
function Inner({ onChanged }: { onChanged: () => void }) {
  const fetchReferrals = useCallback(() => apiFetch<{ referrals: Referral[] }>('/api/admin/referrals').then((d) => d.referrals), [])
  const { data: items, error, reload } = useLoad(fetchReferrals)
  const [told, setTold] = useState<Referral | null>(null)
  const [stale, setStale] = useState(false)
  const show = async (r: Referral | null, isStale = false) => {
    setTold(r)
    setStale(isStale)
    await reload()
    onChanged()
  }
  return (
    <>
      {told && <Told key={told.id} r={told} onUndone={() => show(null)} />}
      <ErrorNote>{stale && '記録できませんでした。ほかの人が先に記録したか、相談が取り消されています。'}</ErrorNote>
      {error ? <Lead>読み込めませんでした。</Lead> : !items ? <Spinner /> : items.length === 0 ? <Lead>まだ伝えていない相談はありません。</Lead> : (
        <>
          <Lead>{TELL_RULE}</Lead>
          <AdminList>{items.map((r) => <Item key={r.id} r={r} onTold={show} onStale={() => show(null, true)} />)}</AdminList>
        </>
      )}
    </>
  )
}

export default function AdminReferralsPage() {
  const [changed, setChanged] = useState<object | null>(null)
  return (
    <AdminShell title="団体に伝える相談" fresh={changed} tip={TELL_TIP}>
      <Inner onChanged={() => setChanged({})} />
    </AdminShell>
  )
}
