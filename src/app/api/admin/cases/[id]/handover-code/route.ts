// 運営｜代理で登録された相談の引き継ぎコードを出し直す。登録した団体が止まった・契約が終わったなどで、本人が団体からコードを受け取れないとき。
// 本人の連絡先は持っていないので、本人から問い合わせがあったときに、本人と確かめてから使う。出したことは audit_logs に必ず残す
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { isUnhandedProxy } from '@/lib/domain/organizationContact'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { reissueHandoverCode } from '@/lib/server/handover'
import { submissionKeyOf } from '@/lib/server/submission'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const { data: c, error } = await supabaseAdmin.from('cases').select('display_id, status, owner_user_id, subject_organization_id, proxy_organization_id, consultee_withdrawn_at').eq('id', id).maybeSingle()
    if (error) throw error
    if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!isUnhandedProxy(c) || consulteeWithdrew(c) || (c.status !== 'OPEN' && c.status !== 'MATCHED')) {
      return NextResponse.json({ error: '引き継ぎ前の代理の相談ではないため、発行できません', code: 'WRONG_STATE' }, { status: 409 })
    }
    const issued = await reissueHandoverCode(id, auth.appUser.id, await submissionKeyOf(request, 'handover', auth.appUser.id, id), 'TEAM')
    if (issued === 'USED' || issued === 'TEAM_ISSUED') return NextResponse.json({ error: '本人がすでに引き継いでいます', code: 'USED' }, { status: 409 })
    if (issued === 'LIMITED') return NextResponse.json({ error: '1 つの相談に発行できるのは、1 日 5 回までです', code: 'RATE_LIMIT' }, { status: 429 })
    // 記録を残せなければ、コードを渡さない(押し直すと、同じコードが返る)
    const { error: logError } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: c.proxy_organization_id, action: 'admin.handover_reissue', target_table: 'cases', target_id: id, metadata: { display_id: c.display_id } })
    if (logError) throw logError
    return NextResponse.json(issued)
  } catch (e) {
    console.error('[api/admin/cases/handover-code]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
