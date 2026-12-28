'use client'

// 運営｜お問い合わせ(最後のセーフティネット)。退会・ログインの方法の付け替え・支え手とのやりとりの困りごとなど
import { useCallback, useState } from 'react'
import { apiFetch } from '@/lib/client/api'
import { useLoad } from '@/lib/client/useLoad'
import { jstTime } from '@/lib/domain/jstDate'
import { AdminShell } from '@/components/admin/AdminShell'
import { AdminItem, AdminList, AdminTabs, Details } from '@/components/admin/parts'
import { Button, FieldName, Lead, Segmented, TextArea } from '@/components/app/ui'
import { contactCategoryLabel } from '@/lib/domain/contactCategories'

type Inquiry = { id: string; display_id: string; role: string | null; name: string | null; email: string; organization: string | null; category: string; message: string; status: string; admin_memo: string | null; created_at: string; users: { display_name: string | null } | null }
const STATUS = [{ key: 'OPEN', text: '未対応' }, { key: 'IN_PROGRESS', text: '対応中' }, { key: 'CLOSED', text: '完了' }] as const
type Status = (typeof STATUS)[number]['key']

function Item({ q, onSaved }: { q: Inquiry; onSaved: () => Promise<void> }) {
  const [memo, setMemo] = useState(q.admin_memo ?? '')
  const [error, setError] = useState<string | null>(null)
  const save = async (status?: Status) => {
    setError(null)
    try {
      await apiFetch('/api/admin/inquiries', { method: 'PATCH', json: { id: q.id, status, admin_memo: memo } })
    } catch {
      setError('保存できませんでした。もう一度お試しください。')
      return
    }
    await onSaved()
  }
  return (
    <AdminItem
      title={contactCategoryLabel(q.category)}
      facts={<><span>{q.display_id}</span><span>{jstTime(q.created_at)}</span></>}
      error={error}
      side={
        <>
          <div className="flex flex-col gap-2">
            <FieldName>状態</FieldName>
            <Segmented label="状態" options={STATUS} value={q.status as Status} onChange={(k) => void save(k)} className="self-start" />
          </div>
          <TextArea label="運営のメモ" compact value={memo} onChange={(e) => setMemo(e.target.value)} />
          <Button variant="outline" disabled={memo === (q.admin_memo ?? '')} onClick={() => void save()}>メモを保存する</Button>
        </>
      }
    >
      <p className="m-0 whitespace-pre-wrap text-lead leading-[1.8]">{q.message}</p>
      <Details rows={[['名前', q.users?.display_name ?? q.name], ['メール', q.email], ['団体', q.organization]]} />
    </AdminItem>
  )
}

export default function InquiriesPage() {
  const [status, setStatus] = useState<Status>('OPEN')
  const fetchInquiries = useCallback(() => apiFetch<{ inquiries: Inquiry[] }>(`/api/admin/inquiries?status=${status}`).then((d) => d.inquiries, () => [] as Inquiry[]), [status])
  const { data: items, reload } = useLoad(fetchInquiries)
  return (
    <AdminShell
      title="お問い合わせ"
      fresh={items}
      tip="メールアドレスの変更を依頼されたときの対応は、依頼した人によって違います。支援団体のメンバーの場合は、団体の管理者に確認してから「メールアドレスの変更」で変更し、確認した内容をメモに残します。相談者の場合は、本人確認の手がかりがないので変更せず、新しいアドレスで登録し直してもらいます。電話番号の確認を済ませた個人の支え手には、ログインの画面の「メールアドレスが使えなくなった方」を案内します。"
    >
      <AdminTabs label="状態" options={STATUS} value={status} onChange={setStatus} />
      {items?.length === 0 && <Lead>ありません。</Lead>}
      {items && items.length > 0 && <AdminList>{items.map((q) => <Item key={q.id} q={q} onSaved={reload} />)}</AdminList>}
    </AdminShell>
  )
}
