'use client'

// 運営｜メールアドレスの変更(#155)。古いアドレスでログインできなくなった支援団体のメンバーのアドレスを変える。
// 運営は先に団体の管理者へ本人からの依頼か確かめる。相談者は確かめる手がかりがないので変えず、新しいアドレスで登録し直してもらう。
// 電話番号を確認した個人の支え手は、ログインの画面の「メールアドレスが使えなくなった方」から自分で入り直して変えられる
import { useState } from 'react'
import { apiFetch, ApiError } from '@/lib/client/api'
import { normalizeEmail } from '@/lib/domain/accountEmail'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList, Inset } from '@/components/admin/parts'
import { Button, Chip, ErrorNote, Facts, Lead, Rows, TextField } from '@/components/app/ui'

type Member = { userId: string; displayName: string; displayId: string; role: 'OWNER' | 'MEMBER'; suspended: boolean }
type Org = { id: string; displayId: string; name: string; vettingStatus: string; members: Member[] }

const VETTING_LABELS: Record<string, string> = { APPLIED: '申し込み', INTERVIEW: '面談の調整中', APPROVED: '承認済み', REJECTED: '見送り', SUSPENDED: '停止' }

function MemberRow({ org, member }: { org: Org; member: Member }) {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // previousNotified: 今までのアドレスに知らせを送れたか(アドレスがなかった人は null)
  const [done, setDone] = useState<{ previousNotified: boolean | null } | null>(null)

  const submit = async () => {
    const address = normalizeEmail(email)
    if (!address) {
      setError('メールアドレスの形式を確認してください')
      return
    }
    if (!confirmed) {
      setError('団体の管理者に確認してから変更してください')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await apiFetch<{ previousNotified: boolean | null }>('/api/admin/accounts/email', { method: 'POST', json: { organizationId: org.id, userId: member.userId, email: address, confirmedWithOrganization: true } })
      setDone(result)
      setOpen(false)
      setEmail('')
      setConfirmed(false)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '変更できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="flex flex-col gap-1">
          <span className="text-body font-bold">{member.displayName || '—'}</span>
          <Facts><span>{member.displayId}</span><span>{member.role === 'OWNER' ? '管理者' : '一般メンバー'}</span>{member.suspended && <Chip color="coral">停止中</Chip>}</Facts>
        </span>
        {!open && !member.suspended && <Button variant="outline" onClick={() => { setDone(null); setOpen(true) }}>メールアドレスを変更する</Button>}
      </div>
      {done && <p className="m-0 rounded-tool bg-leaf-soft px-4 py-3 text-body text-leaf-ink" role="status">{done.previousNotified === false
        ? 'メールアドレスを変更しました。前のアドレスには、変更の通知メールを送信できませんでした。アドレスが変わったことと、新しいアドレスに届くコードでログインできることを、本人に伝えてください。'
        : 'メールアドレスを変更しました。新しいアドレスに届くコードでログインできることを、本人に伝えてください。'}</p>}
      {open && (
        <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <Inset>
            <TextField label="新しいメールアドレス" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
            <label className="flex min-h-[48px] items-center gap-3 text-body">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="h-5 w-5 shrink-0 accent-night" />
              <span>「{org.name}」の管理者に、本人からの依頼だと確認しました</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="night" disabled={busy}>変更する</Button>
              <Button variant="outline" onClick={() => { setOpen(false); setError(null) }}>キャンセル</Button>
            </div>
          </Inset>
        </form>
      )}
      <ErrorNote>{error}</ErrorNote>
    </li>
  )
}

export default function AccountsPage() {
  const [q, setQ] = useState('')
  const [orgs, setOrgs] = useState<Org[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const search = async () => {
    const query = q.trim()
    if (!query) return
    setBusy(true)
    setError(null)
    try {
      const data = await apiFetch<{ organizations: Org[] }>(`/api/admin/accounts?q=${encodeURIComponent(query)}`)
      setOrgs(data.organizations)
    } catch {
      setError('検索できませんでした。もう一度お試しください。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AdminShell
      title="メールアドレスの変更"
      tip="相談者のアドレスは、本人確認の手がかりがないので変更しません。新しいアドレスで登録し直してもらいます。電話番号の確認を済ませた個人の支え手は、ログインの画面の「メールアドレスが使えなくなった方」から自分でログインし直して変更できます。"
    >
      <Lead className="max-w-[720px]">古いアドレスでログインできなくなった、支援団体のメンバーのアドレスを変更します。先に団体の管理者に連絡し、本人からの依頼か確認してください。</Lead>
      <form className="flex max-w-[560px] items-end gap-2" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <TextField label="支援団体の名前" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1" />
        <Button type="submit" variant="night" disabled={busy}>検索</Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
      {orgs?.length === 0 && <Lead>見つかりませんでした(相談者の会社・地域は検索対象外です)。</Lead>}
      {orgs && orgs.length > 0 && (
        <AdminList>
          {orgs.map((org) => (
            <AdminItem key={org.id} title={org.name} facts={<><span>{org.displayId}</span><span>{VETTING_LABELS[org.vettingStatus] ?? org.vettingStatus}</span></>}>
              {org.members.length === 0 ? <Lead>現在、メンバーはいません。</Lead> : <Rows>{org.members.map((m) => <MemberRow key={m.userId} org={org} member={m} />)}</Rows>}
            </AdminItem>
          ))}
        </AdminList>
      )}
    </AdminShell>
  )
}
