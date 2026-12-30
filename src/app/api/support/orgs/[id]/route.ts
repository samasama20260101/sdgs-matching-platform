// 団体のページ(メンバーが見る)。GET: 団体の中身・写真・活動地域・取り組む社会課題・メンバー・招待中 / PATCH: 紹介・連絡先・人数・遠隔・言語・取り組む社会課題(管理だけ)
// 写真を変えるのは ./photo(#178)
// 活動地域を変えるのは ./areas(PUT)
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { myOrgRole } from '@/lib/server/orgAccess'
import { supporterConsentResponse } from '@/lib/server/supportAuth'
import { locales } from '@/i18n/routing'
import { effectiveServiceAreas, type ServiceAreaRow } from '@/lib/domain/serviceAreas'
import { isListedSupporter, isSupporterPurpose, validateSocialLinks, publicSocialLinks, SOCIAL_FIELDS } from '@/lib/domain/publicSupporter'
import { photoUrlOf } from '@/lib/server/supporterPhotos'
import { areaSubjectsForFace, sanitizeSkillAreas } from '@/lib/domain/supportAreas'

const patchSchema = z.object({
  socialLinks: z.unknown().optional(),
  bio: z.string().max(1000).nullable().optional(),
  contactEmail: z.string().email().max(254).nullable().optional(),
  population: z.number().int().positive().max(2_000_000_000).nullable().optional(),
  remoteOk: z.boolean().optional(),
  languages: z.array(z.enum(locales)).min(1).optional(),
  // 取り組む社会課題("PERSON:4" の形。知らない組み合わせは捨てる。#211)
  issueAreas: z.array(z.string().max(20)).max(64).optional(),
})

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const role = await myOrgRole(auth.appUser.id, id)
  if (!role) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // organization_memberships と users の間には外部キーが 2 つある(本人と、招いた人)。
  // どちらで結ぶかを名指ししないと PostgREST が断り(PGRST201)、一員の一覧が空になる
  const [orgRes, areasRes, membersRes, invitesRes] = await Promise.all([
    supabaseAdmin.from('organizations').select('id, display_id, name, org_type, vetting_status, bio, contact_email, population, remote_ok, languages, region_country, prefecture, application, photo_path, issue_areas, social_links, status').eq('id', id).single(),
    supabaseAdmin.from('supporter_service_areas').select('region_code, is_nationwide').eq('organization_id', id),
    supabaseAdmin.from('organization_memberships').select('id, role, status, joined_at, user_id, public_name, users!organization_memberships_user_id_fkey(display_name)').eq('organization_id', id).in('status', ['ACTIVE', 'SUSPENDED']).order('joined_at', { ascending: true }),
    role === 'MEMBER' ? Promise.resolve({ data: [], error: null }) : supabaseAdmin.from('organization_invitations').select('id, email, role, created_at, expires_at').eq('organization_id', id).eq('status', 'PENDING').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: true }),
  ])
  const failed = orgRes.error ?? areasRes.error ?? membersRes.error ?? invitesRes.error
  if (failed) {
    console.error('[api/support/orgs/[id]] GET', failed)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const org = orgRes.data
  if (!org) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // 支援団体のページは、支え手向け利用規約に同意してから(#229)。相談のための団体のメンバーは相談する側なので止めない
  if (isSupporterPurpose(org.application) && !auth.consents.supporter) return supporterConsentResponse()
  const members = membersRes.data
  const invites = invitesRes.data
  const country = (org.region_country as string | null) ?? 'JP'
  // 申し込みの中身(application)は画面に返さない。写真は公開のアドレスにして返す(#178)
  const { application, photo_path: photoPath, status, ...shown } = org
  const listed = isListedSupporter({ application, vetting_status: org.vetting_status as string, status: status as string })
  return NextResponse.json({
    // 連絡先のメールは、直せる管理の人にだけ返す(メンバーの画面には出さない)
    organization: { ...shown, contact_email: role === 'OWNER' ? shown.contact_email : null, supporter: isSupporterPurpose(application), listed, photoUrl: photoUrlOf(photoPath as string | null) },
    areas: { country, ...effectiveServiceAreas((areasRes.data ?? []) as ServiceAreaRow[], org.prefecture as string | null) },
    myRole: role,
    // 公開ページに載せている名前は、本人と、不適切な名前を消せる管理の人にだけ、だれのものかが分かる形で返す
    members: (members ?? []).map((m) => {
      const u = m.users as unknown as { display_name?: string } | null
      return { id: m.id, role: m.role, status: m.status, joinedAt: m.joined_at, displayName: u?.display_name ?? '—', isMe: m.user_id === auth.appUser.id, publicName: listed && (role === 'OWNER' || m.user_id === auth.appUser.id) ? (m.public_name as string | null) : null }
    }),
    invitations: invites ?? [],
  })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if ((await myOrgRole(auth.appUser.id, id)) !== 'OWNER') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const p = parsed.data
  const update: Record<string, unknown> = {}
  if (p.socialLinks !== undefined) {
    const current = await supabaseAdmin.from('organizations').select('social_links, application').eq('id', id).single()
    if (current.error || !current.data) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    if (!isSupporterPurpose(current.data.application)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    const oldLinks = current.data.social_links as Record<string, unknown> | null
    const submitted = p.socialLinks && typeof p.socialLinks === 'object' && !Array.isArray(p.socialLinks) ? { ...p.socialLinks as Record<string, unknown> } : p.socialLinks
    const legacyLine = submitted && typeof submitted === 'object' && 'line' in submitted && typeof submitted.line === 'string' && submitted.line === oldLinks?.line && publicSocialLinks({ line: submitted.line }).some((link) => link.href === null) ? submitted.line : null
    if (legacyLine && submitted && typeof submitted === 'object') (submitted as Record<string, unknown>).line = ''
    const result = validateSocialLinks(submitted)
    if ('code' in result) return NextResponse.json({ error: '入力を確かめてください', code: result.code }, { status: 400 })
    if (legacyLine) result.value.line = legacyLine
    const existing = current.data.social_links && typeof current.data.social_links === 'object' && !Array.isArray(current.data.social_links) ? { ...current.data.social_links } : {}
    for (const key of SOCIAL_FIELDS) delete existing[key]
    update.social_links = { ...existing, ...result.value }
  }

  if (p.bio !== undefined) update.bio = p.bio
  if (p.contactEmail !== undefined) update.contact_email = p.contactEmail
  if (p.population !== undefined) update.population = p.population
  if (p.remoteOk !== undefined) update.remote_ok = p.remoteOk
  if (p.languages !== undefined) update.languages = p.languages
  if (p.issueAreas !== undefined) update.issue_areas = sanitizeSkillAreas(p.issueAreas, areaSubjectsForFace('ORGANIZATION'))
  const { error } = await supabaseAdmin.from('organizations').update(update).eq('id', id)
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: id, action: 'organization.update', target_table: 'organizations', target_id: id, metadata: { fields: Object.keys(update) } })
  return NextResponse.json({ ok: true })
}
