// コーディネーターの申し込み(#212)。GET: 契約の種類と料金・申し込める自分の団体 / POST: 申し込む。
// 面談の審査はしない。運営が契約を確認すると(/api/admin/coordinators)、その期間だけ使える。
// 申し込みを閉じているあいだは、どちらも断る(src/lib/coordinatorApplications.ts)。
// 新しい団体は用途 COORDINATOR で作り、支援団体の審査にも公開の一覧にも出さない(src/lib/domain/orgVetting.ts)
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportNow, loadFaces } from '@/lib/faces'
import { coordinatorApplicationsOpen } from '@/lib/coordinatorApplications'
import { underSupporterAgeResponse } from '@/lib/server/supportAuth'
import { recordSupporterConsent } from '@/lib/server/consents'
import { supporterConsentShape } from '@/lib/validation/person'
import { notifyOps } from '@/lib/server/opsNotify'
import { COORDINATOR_ORG_TYPES, CONTRACT_PLANS, coordinatorKind } from '@/lib/domain/coordinator'
import { initialVettingStatus, newApplication } from '@/lib/domain/orgVetting'
import { assignmentSchema, checkAssignment, contactSchema } from '@/lib/server/coordinatorInput'
import { saveWholeAssignment } from '@/lib/server/coordinator'

const serverError = () => NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
const closed = () => NextResponse.json({ error: 'コーディネーターの申し込みは準備中です', code: 'APPLICATIONS_CLOSED' }, { status: 403 })

const schema = z.object({
  // どちらか片方: 今ある団体で申し込む / 新しい団体を登録する
  organizationId: z.string().uuid().nullable(),
  newOrganization: z.object({
    name: z.string().transform((v) => v.normalize('NFKC').trim()).pipe(z.string().min(1).max(100)),
    orgType: z.enum(COORDINATOR_ORG_TYPES),
  }).nullable(),
  assignment: assignmentSchema,
  plan: z.enum(CONTRACT_PLANS),
  contact: contactSchema,
  ...supporterConsentShape,
}).refine((v) => (v.organizationId === null) !== (v.newOrganization === null))

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!coordinatorApplicationsOpen()) return closed()
  try {
    const [{ data: plans, error }, faces] = await Promise.all([
      supabaseAdmin.from('coordinator_plans').select('plan, fee_yen, months'),
      loadFaces(auth.appUser.id),
    ])
    if (error) throw error
    const mine = faces.organizations.filter((o) => o.role === 'OWNER' && coordinatorKind(o.orgType) !== null && o.vettingStatus !== 'SUSPENDED')
    const { data: requested, error: rError } = mine.length > 0
      ? await supabaseAdmin.from('coordinator_contracts').select('organization_id').eq('status', 'REQUESTED').in('organization_id', mine.map((o) => o.organizationId))
      : { data: [], error: null }
    if (rError) throw rError
    const waiting = new Set((requested ?? []).map((r) => r.organization_id as string))
    return NextResponse.json({
      plans: Object.fromEntries((plans ?? []).map((p) => [p.plan, { feeYen: p.fee_yen, months: p.months }])),
      organizations: mine.map((o) => ({ id: o.organizationId, name: o.organizationName, orgType: coordinatorKind(o.orgType), state: o.isCoordinator ? 'ACTIVE' : waiting.has(o.organizationId) || o.contractStartsOn !== null ? 'REQUESTED' : 'NONE' })),
    })
  } catch (e) {
    console.error('[api/coordinator/application] GET', e)
    return serverError()
  }
}

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!coordinatorApplicationsOpen()) return closed()
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  const input = parsed.data
  if (!(await canSupportNow(auth.appUser.id))) return underSupporterAgeResponse()

  try {
    const userId = auth.appUser.id
    let orgType = input.newOrganization?.orgType ?? null
    if (input.organizationId) {
      const face = (await loadFaces(userId)).organizations.find((o) => o.organizationId === input.organizationId)
      const kind = coordinatorKind(face?.orgType)
      if (!face || face.role !== 'OWNER' || !kind || face.vettingStatus === 'SUSPENDED') {
        return NextResponse.json({ error: 'この団体では申し込めません', code: 'NOT_APPLICABLE' }, { status: 409 })
      }
      // 使えているあいだの契約の変更は、設定の「契約と支払い」から
      if (face.isCoordinator) return NextResponse.json({ error: 'もう使えます', code: 'ALREADY_ACTIVE' }, { status: 409 })
      // 確認待ち・運営の確認が済んで開始日を待っている
      if (face.contractRequested || face.contractStartsOn !== null) return NextResponse.json({ error: 'もう申し込んでいます', code: 'ALREADY_REQUESTED' }, { status: 409 })
      orgType = kind
    }
    if (!orgType) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
    const checked = await checkAssignment(orgType, input.assignment)
    if (!checked.ok) return NextResponse.json({ error: '担当を確かめてください', code: checked.code }, { status: 400 })

    let organizationId = input.organizationId
    if (input.newOrganization) {
      // 同じ人が短い間に団体を作りすぎない(/api/orgs と同じ)
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { count } = await supabaseAdmin.from('organization_memberships').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('role', 'OWNER').gte('created_at', since)
      if ((count ?? 0) >= 5) return NextResponse.json({ error: '少し時間をおいてください', code: 'RATE_LIMIT' }, { status: 429 })
      const { data: org, error } = await supabaseAdmin.from('organizations').insert({
        name: input.newOrganization.name,
        org_type: orgType,
        vetting_status: initialVettingStatus('COORDINATOR'),
        region_country: 'JP',
        prefecture: checked.prefectureCode,
        application: newApplication('COORDINATOR', undefined),
        reception_status: 'UNAVAILABLE',
        status: 'ACTIVE',
        display_id: '',
      }).select('id').single()
      if (error) throw error
      organizationId = org.id as string
      const { error: mError } = await supabaseAdmin.from('organization_memberships').insert({ organization_id: organizationId, user_id: userId, role: 'OWNER', status: 'ACTIVE', joined_at: new Date().toISOString() })
      if (mError) throw mError
    }
    if (!organizationId) return serverError()

    await recordSupporterConsent(userId)
    // 担当を先に、契約の行を最後に入れる。途中で失敗したとき、担当のない申し込みが残らず、もう一度申し込める
    await saveWholeAssignment(organizationId, checked.value)
    const { data: contract, error: cError } = await supabaseAdmin.from('coordinator_contracts').insert({
      organization_id: organizationId,
      plan: input.plan,
      contact_department: input.contact.department,
      contact_name: input.contact.name,
      contact_email: input.contact.email,
      requested_by_user_id: userId,
    }).select('id').single()
    if (cError) {
      if (cError.code === '23505') return NextResponse.json({ error: 'もう申し込んでいます', code: 'ALREADY_REQUESTED' }, { status: 409 })
      throw cError
    }
    const { data: org, error: oError } = await supabaseAdmin.from('organizations').select('display_id, name').eq('id', organizationId).single()
    if (oError) throw oError
    await supabaseAdmin.from('audit_logs').insert({ actor_user_id: userId, organization_id: organizationId, action: 'coordinator.apply', target_table: 'coordinator_contracts', target_id: contract.id, metadata: { plan: input.plan } })
    after(async () => {
      const { data: region } = checked.prefectureCode
        ? await supabaseAdmin.from('regions').select('name_local').eq('code', checked.prefectureCode).maybeSingle()
        : { data: null }
      await notifyOps({ kind: 'COORDINATOR_APPLICATION', organizationDisplayId: org.display_id as string, name: org.name as string, orgType, regionName: (region?.name_local as string | undefined) ?? null })
    })
    return NextResponse.json({ ok: true, organizationId })
  } catch (e) {
    console.error('[api/coordinator/application] POST', e)
    return serverError()
  }
}
