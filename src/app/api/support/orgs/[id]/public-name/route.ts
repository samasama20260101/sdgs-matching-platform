// 支援団体の公開ページに載せる、自分の名前。PUT { name }: 載せる・変更する / DELETE: 載せるのをやめる(規約に同意し直していない人もできる)。
// 変えられるのは自分の名前だけ(団体の管理の人も、ほかの人の名前を載せられない。不適切な名前を消すのは ../members/[membershipId])。
// 名前の決まりは src/lib/domain/publicMemberName.ts、公開の一覧に載っている団体かは DB の set_public_member_name(migrations/v2_44)が見る
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportNow } from '@/lib/faces'
import { parsePublicMemberName } from '@/lib/domain/publicMemberName'
import { supporterConsentResponse, underSupporterAgeResponse } from '@/lib/server/supportAuth'

const schema = z.object({ name: z.string().max(400) })

async function save(organizationId: string, userId: string, name: string | null) {
  const { data, error } = await supabaseAdmin.rpc('set_public_member_name', { p_organization_id: organizationId, p_user_id: userId, p_name: name })
  if (error) {
    console.error('[api/support/orgs/public-name]', error.code)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const code = (data as { error?: string }).error
  if (code === 'NOT_MEMBER') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (code) return NextResponse.json({ error: '公開ページのない支援団体です', code }, { status: 409 })
  // 名前そのものは記録に入れない(消したあとに残さない)
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: userId, organization_id: organizationId, action: name === null ? 'organization.public_name_remove' : 'organization.public_name_update', target_table: 'organization_memberships', target_id: null, metadata: {} })
  return NextResponse.json({ ok: true, name })
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!auth.consents.supporter) return supporterConsentResponse()
  if (!(await canSupportNow(auth.appUser.id))) return underSupporterAgeResponse()
  const body = schema.safeParse(await request.json().catch(() => null))
  const parsed = body.success ? parsePublicMemberName(body.data.name) : null
  if (!parsed?.ok) return NextResponse.json({ error: '入力内容を確認してください', code: `NAME_${parsed ? parsed.reason : 'LENGTH'}` }, { status: 400 })
  return save(id, auth.appUser.id, parsed.name)
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return save(id, auth.appUser.id, null)
}
