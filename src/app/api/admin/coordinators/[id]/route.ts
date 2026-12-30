// 運営｜契約を確認して使えるようにする・見送る・期間を直す・更新する・終える(#212)。操作はすべて監査ログに残す
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { CONTRACT_PLANS, END_REASONS, trialBlocker } from '@/lib/domain/coordinator'
import { isSupporterPurpose } from '@/lib/domain/publicSupporter'
import { withdrawOffersOfUnableOrganizations } from '@/lib/server/offerStanding'
import { contractConflict } from '@/lib/server/coordinatorContracts'
import { mailConsulteesOfStopped } from '@/lib/server/contractEnd'
import { sendLeadNoticesSoon } from '@/lib/server/leadNotices'
import { sendRecruitmentNoticesSoon } from '@/lib/server/recruitmentNotices'
import { pushesLast } from '@/lib/server/webPush'
import { retryDeadlock } from '@/lib/server/retryDeadlock'
import { escalateSoon } from '@/lib/server/unmatchedCases'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v)
const period = { startsOn: day, endsOn: day }
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('CONFIRM'), plan: z.enum(CONTRACT_PLANS), signed: z.literal(true), ...period }),
  z.object({ action: z.literal('DECLINE') }),
  z.object({ action: z.literal('CHANGE_PERIOD'), ...period }),
  z.object({ action: z.literal('RENEW'), ...period }),
  // 違反(VIOLATION)のときは、利用の停止も同時に行い、支援中の相談も続けさせない
  z.object({ action: z.literal('END'), reason: z.enum(END_REASONS) }),
]).refine((v) => !('startsOn' in v) || v.startsOn <= v.endsOn)

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: '入力内容を確認してください', code: 'INVALID' }, { status: 400 })
  const p = parsed.data
  const failed = (e: unknown) => {
    console.error('[api/admin/coordinators/:id]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  const { data: contract, error } = await supabaseAdmin.from('coordinator_contracts').select('*').eq('id', id).maybeSingle()
  if (error) return failed(error)
  if (!contract) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const wrongState = NextResponse.json({ error: '現在の状態では操作できません', code: 'WRONG_STATE' }, { status: 409 })
  const now = new Date().toISOString()
  const requested = p.action === 'CONFIRM' || p.action === 'DECLINE'
  if (contract.status !== (requested ? 'REQUESTED' : 'ACTIVE')) return wrongState

  // 同じ団体の契約の期間は重ねない(更新の二度押しや、お試しの途中から始まる本契約を断る)
  const overlapping = NextResponse.json({ error: 'この契約の期間が、この団体のほかの契約と重なっています。開始日と終了日を確認してください。', code: 'OVERLAP' }, { status: 409 })
  if ('startsOn' in p) {
    let q = supabaseAdmin.from('coordinator_contracts').select('id').eq('organization_id', contract.organization_id).eq('status', 'ACTIVE').lte('starts_on', p.endsOn).gte('ends_on', p.startsOn)
    if (p.action !== 'RENEW') q = q.neq('id', id)
    const { data: others, error: lError } = await q.limit(1)
    if (lError) return failed(lError)
    if ((others ?? []).length > 0) return overlapping
  }

  // お試しは、1 つの団体に 1 回・6 か月まで(coordinator.ts の trialBlocker)。期間を変えるときは、長さだけを見る
  const trialUsed = NextResponse.json({ error: 'この団体は、お試し契約を利用済みです', code: 'TRIAL_USED' }, { status: 409 })
  const trialTooLong = NextResponse.json({ error: 'お試し契約は、6 か月までです。終了日を確認してください。', code: 'TRIAL_TOO_LONG' }, { status: 409 })
  const conflictOf = (e: { code?: string; message?: string }) => {
    const conflict = contractConflict(e)
    return conflict ? { TRIAL_USED: trialUsed, TRIAL_TOO_LONG: trialTooLong, OVERLAP: overlapping }[conflict] : failed(e)
  }
  if (p.action === 'CONFIRM' ? p.plan === 'TRIAL' : p.action === 'CHANGE_PERIOD' && contract.plan === 'TRIAL') {
    const { data: all, error: tError } = p.action === 'CONFIRM' ? await supabaseAdmin.from('coordinator_contracts').select('id, plan, status').eq('organization_id', contract.organization_id) : { data: [], error: null }
    if (tError) return failed(tError)
    const blocker = trialBlocker((all ?? []) as { id: string; plan: string; status: string }[], { startsOn: 'startsOn' in p ? p.startsOn : null, endsOn: 'endsOn' in p ? p.endsOn : null, exceptId: id })
    if (blocker) return blocker === 'USED' ? trialUsed : trialTooLong
  }

  let targetId = id
  if (p.action === 'RENEW') {
    const { data: next, error: iError } = await supabaseAdmin.from('coordinator_contracts').insert({
      organization_id: contract.organization_id, plan: 'ANNUAL', status: 'ACTIVE', starts_on: p.startsOn, ends_on: p.endsOn,
      contact_department: contract.contact_department, contact_name: contract.contact_name, contact_email: contract.contact_email,
      confirmed_by_user_id: auth.appUser.id, confirmed_at: now,
    }).select('id').single()
    // 同時に 2 回押されたときは、DB の一意の索引が 2 つ目を断る
    if (iError) return conflictOf(iError)
    targetId = next.id as string
  } else if (p.action === 'END') {
    // 終了と、違反のときの利用の停止・支援中の相談の後始末は、DB の 1 つの処理で行う(migrations/v2_51)。止めると相談の鍵を待つので、行き詰まって断られたらやり直す
    const { data, error: eError } = await retryDeadlock(() => supabaseAdmin.rpc('end_coordinator_contract', { p_contract_id: id, p_reason: p.reason, p_user_id: auth.appUser.id }))
    if (eError) return failed(eError)
    const { ended, stopped = [], waiting = [] } = data as { ended: boolean; stopped?: { id: string; display_id: string }[]; waiting?: string[] }
    if (!ended) return wrongState
    if (p.reason === 'VIOLATION') {
      // 止めた団体の後始末は、審査の画面で止めたとき(/api/admin/orgs/[id])と同じ
      // スマホへの通知は、3 つのメールがすべて済んでから
      after(() => pushesLast(() => Promise.all([sendRecruitmentNoticesSoon(), sendLeadNoticesSoon(), mailConsulteesOfStopped(contract.organization_id as string, stopped)])))
      // 受付中に戻った相談と、申し出を取り下げた相談に、ほかの申し出がなければ、支援をやめたときと同じように運営に知らせる
      after(() => escalateSoon([...new Set([...stopped.map((c) => c.id), ...waiting])]))
    }
  } else {
    const update = p.action === 'CONFIRM' ? { status: 'ACTIVE', plan: p.plan, starts_on: p.startsOn, ends_on: p.endsOn, confirmed_by_user_id: auth.appUser.id, confirmed_at: now }
      : p.action === 'DECLINE' ? { status: 'DECLINED', closed_at: now }
      // 終了日を変えたら、契約の終わりが近いことを、もう一度知らせられるようにする
      : { starts_on: p.startsOn, ends_on: p.endsOn, ...(p.endsOn !== contract.ends_on && { end_notice_sent_at: null }) }
    const { data: updated, error: uError } = await supabaseAdmin.from('coordinator_contracts').update(update).eq('id', id).eq('status', contract.status).select('id').maybeSingle()
    if (uError) return conflictOf(uError)
    if (!updated) return wrongState
    if (p.action === 'CONFIRM') {
      // 相談のための団体は、確認したときに支える側の用途に変える(見送ったときは相談のための団体のまま。団体としての相談は続けられる)
      const { data: org, error: oError } = await supabaseAdmin.from('organizations').select('application').eq('id', contract.organization_id).single()
      if (oError) return failed(oError)
      if (!isSupporterPurpose(org.application)) {
        const { error: pError } = await supabaseAdmin.from('organizations').update({ application: { ...(org.application as Record<string, unknown> | null), purpose: 'COORDINATOR' } }).eq('id', contract.organization_id)
        if (pError) return failed(pError)
      }
    }
  }
  // 終えた・期間を過去に縮めた団体の、まだ選ばれていない申し出を取り下げる。失敗しても毎日の処理で拾う
  if (p.action === 'END' || p.action === 'CHANGE_PERIOD') {
    await withdrawOffersOfUnableOrganizations([contract.organization_id as string]).then(({ caseIds }) => after(() => escalateSoon(caseIds))).catch((e: unknown) => console.error('[api/admin/coordinators/:id] offers:', e))
  }
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, organization_id: contract.organization_id, action: 'admin.coordinator_contract', target_table: 'coordinator_contracts', target_id: targetId, metadata: { ...p, from: contract.status } })
  return NextResponse.json({ ok: true })
}
