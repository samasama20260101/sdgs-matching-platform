// 相談する側の操作: 取り消す / 解決を確定する(ありがとうを贈る・その後の経過を書く) / まだ解決していないと返す / 解決のあとでありがとうを贈る・経過を書く
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCaseAccess, type CaseRow } from '@/lib/server/caseAccess'
import { caseBlockedResponse } from '@/lib/server/supportAuth'
import { postSystemMessage } from '@/lib/server/systemMessages'
import { sanitizeThanks, type ThanksWord } from '@/lib/domain/offers'
import { summarizeResolvedCase } from '@/lib/server/caseKnowledge'
import { offerMemberUserId } from '@/lib/domain/caseMember'
import { parseCancelReason } from '@/lib/domain/cancelReason'
import { OUTCOME_SEQ, isBlankText, outcomeNeedsCheck, sanitizeAddendum } from '@/lib/domain/caseAddenda'
import { loadOutcome } from '@/lib/server/caseAddenda'
import { caseOutcomeOpen } from '@/lib/caseOutcomeOpen'
import { notifyOps } from '@/lib/server/opsNotify'

const schema = z.object({
  action: z.enum(['cancel', 'confirmResolved', 'notYet', 'thanks', 'outcome']),
  thanks: z.array(z.string()).optional(),
  // 取り消す理由(cancel のときは必須)と、書かなくてもよい文章。parseCancelReason で確かめる
  reason: z.unknown().optional(),
  note: z.unknown().optional(),
  // 講じた対策とその後の経過(confirmResolved では任意、outcome では必須)。形が違っても解決は止めないので、ここでは確かめない
  outcome: z.unknown().optional(),
})

function fail(status: number, error: string, code?: string) {
  return NextResponse.json(code ? { error, code } : { error }, { status })
}

// 選ばれた支え手(3 者まで)に、ありがとうの言葉と記録を付ける
async function giveThanks(caseId: string, userId: string, thanks: ThanksWord[]) {
  if (thanks.length === 0) return
  const { data: accepted } = await supabaseAdmin
    .from('offers')
    .select('supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id')
    .eq('case_id', caseId)
    .eq('status', 'ACCEPTED')
  const rows = (accepted ?? []).flatMap((o) => thanks.map((word) => ({
    case_id: caseId,
    supporter_user_id: offerMemberUserId({ supporter_user_id: o.supporter_user_id as string | null, created_by_user_id: o.created_by_user_id as string | null }),
    supporter_organization_id: o.supporter_organization_id as string | null,
    given_by_user_id: userId,
    badge_key: word,
  })))
  if (rows.length > 0) await supabaseAdmin.from('supporter_badges').insert(rows)
  // ありがとうは選んだ言葉の数によらず1回(支え手ごとに1行)
  const thanksRows = (accepted ?? []).map((o) => ({
    user_id: offerMemberUserId({ supporter_user_id: o.supporter_user_id as string | null, created_by_user_id: o.created_by_user_id as string | null }),
    organization_id: o.supporter_organization_id as string | null,
    case_id: caseId,
    kind: 'THANKS',
    points: 0,
  }))
  if (thanksRows.length > 0) await supabaseAdmin.from('contributions').insert(thanksRows)
}

// 経過の行。直せない・消せない(届けた相談への追記と同じ)
const outcomeRow = (caseId: string, userId: string, body: string) => ({ case_id: caseId, kind: 'OUTCOME', seq: OUTCOME_SEQ, body, created_by_user_id: userId })

const summarize = (caseId: string) => summarizeResolvedCase(caseId).then(() => undefined).catch((e) => console.error('[api/cases/actions] knowledge:', e))

// 経過の保存を待つ上限。過ぎたら、保存できていないものとして先へ進む(あとから保存されていても、同じ文の押し直しは保存済みとして扱う)
const SAVE_WAIT_MS = 5_000

// SAVED = 保存した / SAME = 同じ文がもう保存してある / OTHER = 別の経過がもうある / FAILED = 保存できていない
type Stored = 'SAVED' | 'SAME' | 'OTHER' | 'FAILED'

// 経過を 1 回だけ保存する。例外にせず、返ってこなくても SAVE_WAIT_MS で FAILED を返す
async function storeOutcome(caseId: string, userId: string, body: string): Promise<Stored> {
  const already = async (): Promise<Stored | null> => {
    const outcome = await loadOutcome(caseId)
    return outcome && (outcome.body === body ? 'SAME' : 'OTHER')
  }
  const store = async (): Promise<Stored> => {
    const { error } = await supabaseAdmin.from('case_addenda').insert(outcomeRow(caseId, userId, body)).select('id').single()
    if (!error) return 'SAVED'
    const found = error.code === '23505' ? await already() : null
    if (!found) throw error
    return found
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Stored>((resolve) => { timer = setTimeout(() => { console.error('[api/cases/actions] outcome: timeout'); resolve('FAILED') }, SAVE_WAIT_MS) })
  const stored = store().catch((e: unknown): Stored => { console.error('[api/cases/actions] outcome:', (e as { code?: string }).code ?? 'unknown'); return 'FAILED' })
  return Promise.race([stored, late]).finally(() => clearTimeout(timer))
}

// 別の経過がもうある相談で、まだ知らせていないか。印を付けられた 1 回だけ true(文を変えて何度も送られても、知らせは増えない)。印を付けられない不調のときは知らせる
async function firstOtherText(caseId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('case_addenda').update({ other_text_told_at: new Date().toISOString() }).eq('case_id', caseId).eq('kind', 'OUTCOME').is('other_text_told_at', null).select('id')
  if (error) console.error('[api/cases/actions] other text:', error.code)
  return error !== null || (data ?? []).length > 0
}

// 経過に命・暴力にかかわる言葉があれば、保存できなくても運営に知らせる(文は載せない。相談の判定は変えない)
async function alertOutcome(c: CaseRow, outcome: unknown, stored: Stored): Promise<void> {
  if (stored === 'SAME' || typeof outcome !== 'string' || !outcomeNeedsCheck(outcome)) return
  if (stored === 'OTHER' && !(await firstOtherText(c.id))) return
  await notifyOps({ kind: 'OUTCOME_WORDS', caseId: c.id, displayId: c.display_id, urgent: c.urgency === 'High', sensitive: c.is_sensitive, saved: stored === 'SAVED' })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return fail(404, 'Not found')
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fail(400, '入力を確かめてください', 'INVALID')
  if (parsed.data.action === 'outcome' && !caseOutcomeOpen()) return fail(403, 'いまは経過を書けません', 'OUTCOME_CLOSED')

  const access = await resolveCaseAccess(auth, id).catch(() => null)
  if (access?.role === 'BLOCKED') return caseBlockedResponse(access)
  if (!access || access.role !== 'CONSULTEE') return fail(404, 'Not found')
  if (!access.canDecide) return fail(403, '担当の人だけが決められます', 'NOT_ASSIGNEE')
  const c = access.caseRow
  const userId = auth.appUser.id

  if (parsed.data.action === 'cancel') {
    if (!['OPEN', 'MATCHED'].includes(c.status)) return fail(409, 'この相談はもう取り消せません', 'NOT_ACTIVE')
    const why = parseCancelReason(parsed.data.reason, parsed.data.note)
    // reason がないのは、理由を聞く前の版の画面を開いたままの人
    if (!why) return fail(400, parsed.data.reason === undefined ? '画面が新しくなりました。ページを読み直してから、もう一度取り消してください' : '取り消す理由を1つ選んでください', 'CANCEL_REASON_REQUIRED')
    // 理由を読めるのは運営だけ(/admin/cases/[id])。相談者・支え手に返す API では読まない(#241)
    const { error } = await supabaseAdmin.from('cases').update({ status: 'CANCELLED', cancel_reason: why.reason, cancel_reason_note: why.note, updated_at: new Date().toISOString() }).eq('id', id).in('status', ['OPEN', 'MATCHED'])
    if (error) return fail(500, 'サーバーエラーが発生しました')
    await supabaseAdmin.from('offers').update({ status: 'DECLINED', declined_at: new Date().toISOString(), declined_by_user_id: userId }).eq('case_id', id).in('status', ['PENDING', 'INVITED'])
    await postSystemMessage(id, userId, 'cancelled')
    return NextResponse.json({ ok: true })
  }

  if (parsed.data.action === 'notYet') {
    if (c.status !== 'MATCHED' || !c.supporter_resolved_at) return fail(409, '解決の報告がありません', 'NO_REPORT')
    const { error } = await supabaseAdmin.from('cases').update({ supporter_resolved_at: null, updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'MATCHED')
    if (error) return fail(500, 'サーバーエラーが発生しました')
    await postSystemMessage(id, userId, 'resolvedNotYet')
    return NextResponse.json({ ok: true })
  }

  // 解決のあとでありがとうを贈る: 確定のときに選ばなかった人が、あとから1回だけ贈れる
  if (parsed.data.action === 'thanks') {
    if (c.status !== 'RESOLVED') return fail(409, 'まだ解決していません', 'NOT_RESOLVED')
    const thanks = sanitizeThanks(parsed.data.thanks)
    if (thanks.length === 0) return fail(400, '入力を確かめてください', 'INVALID')
    const { count, error } = await supabaseAdmin.from('supporter_badges').select('id', { count: 'exact', head: true }).eq('case_id', id)
    if (error) return fail(500, 'サーバーエラーが発生しました')
    if ((count ?? 0) > 0) return fail(409, 'もうありがとうを贈っています', 'ALREADY')
    await giveThanks(id, userId, thanks)
    return NextResponse.json({ ok: true })
  }

  // 解決のあとで経過を書く: 確定のときに書かなかった人と、自動で解決になった相談のため。1 回だけ
  if (parsed.data.action === 'outcome') {
    if (c.status !== 'RESOLVED') return fail(409, 'まだ解決していません', 'NOT_RESOLVED')
    const body = sanitizeAddendum(parsed.data.outcome)
    if (!body) return fail(400, '入力を確かめてください', 'INVALID')
    const storing = storeOutcome(id, userId, body)
    // 保存を待つ前に after に渡す(端末との接続が切れても、続きまで進む)
    after(async () => {
      const stored = await storing
      await Promise.all([alertOutcome(c, body, stored), stored === 'SAVED' && summarize(id)])
    })
    const stored = await storing
    if (stored === 'OTHER') return fail(409, 'もう経過を書いています', 'ALREADY')
    if (stored === 'FAILED') return fail(500, 'サーバーエラーが発生しました')
    return NextResponse.json({ ok: true })
  }

  // 解決を確定する: 支え手が解決を報告してから(相談した人が確定したものだけを社会貢献に数える)
  if (c.status !== 'MATCHED' || !c.supporter_resolved_at) return fail(409, '解決の報告がありません', 'NO_REPORT')
  const now = new Date().toISOString()
  const { data: updated, error: resolveError } = await supabaseAdmin
    .from('cases')
    .update({ status: 'RESOLVED', resolved_at: now, updated_at: now })
    .eq('id', id)
    .eq('status', 'MATCHED')
    .select('id')
    .maybeSingle()
  if (resolveError) return fail(500, 'サーバーエラーが発生しました')
  if (!updated) return fail(409, 'もう解決になっています', 'ALREADY')

  const { error: recordError } = await supabaseAdmin.rpc('record_case_resolution', { p_case_id: id })
  if (recordError) console.error('[api/cases/actions] record:', recordError)

  await giveThanks(id, userId, sanitizeThanks(parsed.data.thanks))

  await postSystemMessage(id, userId, 'resolvedConfirmed')
  // 入口が閉じていれば、送られてきた経過は読まない(書かなかったときと同じに進む)
  const outcome = caseOutcomeOpen() ? parsed.data.outcome : undefined
  const written = outcome !== undefined && outcome !== null && !(typeof outcome === 'string' && isBlankText(outcome))
  const body = sanitizeAddendum(outcome)
  const saving = written ? (body ? storeOutcome(id, userId, body) : Promise.resolve<Stored>('FAILED')) : null
  // 要約には経過も使うので、保存が終わってから作る(保存できなくても作る)。知らせと要約はどちらも待つので、並べて流す(Workers は応答のあとを 30 秒で打ち切る)
  after(async () => {
    const stored = await saving
    await Promise.all([stored && alertOutcome(c, outcome, stored), summarize(id)])
  })
  const stored = await saving
  return NextResponse.json({ ok: true, ...(stored && { outcomeSaved: stored === 'SAVED' || stored === 'SAME' }) })
}
