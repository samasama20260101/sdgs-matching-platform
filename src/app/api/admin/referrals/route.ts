// 運営｜団体に伝える相談の一覧。相談者が「運営から伝えてもらう」を選び、まだ伝えていない団体と窓口(団体ごとに 1 件、頼まれた順)。
// 相談の題と本文は返さない(読むのは /admin/cases/[id] で、開いたことを記録に残す)
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { entryNotes } from '@/lib/domain/tellReferral'
import { byIds } from '@/lib/server/readAll'
import { waitingReferrals } from '@/lib/server/referrals'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  try {
    const waiting = await waitingReferrals()
    const entries = await byIds<{ id: string; name: string; phone: string | null; website_url: string | null; visibility: string; verification_status: string }>(waiting.map((r) => r.entryId), (ids) =>
      supabaseAdmin.from('directory_entries').select('id, name, phone, website_url, visibility, verification_status').in('id', ids))
    const entryById = new Map(entries.map((e) => [e.id, e]))
    return NextResponse.json({
      referrals: waiting.map((r) => {
        const e = entryById.get(r.entryId)
        return { id: r.id, caseId: r.caseId, displayId: r.displayId, askedAt: r.consentedAt, name: e?.name ?? '—', phone: e?.phone ?? null, website: e?.website_url ?? null, ...(e && entryNotes(e)) }
      }),
    })
  } catch (e) {
    console.error('[api/admin/referrals]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
