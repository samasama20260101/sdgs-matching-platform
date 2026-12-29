import 'server-only'

// 手伝いの参加が決まった人と、募集した団体のやりとり(#242)。recruitment_messages の中身を読むのは、このファイルだけ。
// 通信の秘密なので、運営・AI・集計・返事のリマインド・翻訳から読まない(プライバシーポリシー 第10条・第11条1項。scripts/tests/recruitmentReaders.test.ts が見る)。
//   - 読めるのは、応募した本人と、募集した団体の今のメンバーだけ。ほかの人には、応募があることも教えない(404)
//   - 参加が決まる前・退会した人の応募・90 日の片付けのあとは 404。取り消しになった・来なかった応募では、読めるが書けない(talkState)
//   - 団体のだれが書いたかは、応募した人に見せない。知らせのメールに、中身と名前を書かない
import type { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { isListedSupporter } from '@/lib/domain/publicSupporter'
import { talkState } from '@/lib/domain/recruitment'
import { previewText } from '@/lib/domain/talk'
import { allPages } from './contributions'
import { notifyUsers } from './notifyUser'
import { closedResponse, loadApplication, loadApplications, loadRecruitments, NOBODY, recruitmentItems, refuse, requireApplicant, requireRecruiter, type ApplicationRow, type RecruitmentRow } from './recruitments'
import { insertOnce } from './submission'

type Side = 'PERSON' | 'ORGANIZATION'
export type Talk = { userId: string; side: Side; application: ApplicationRow; row: RecruitmentRow; open: boolean }

const stateOf = (a: ApplicationRow, row: RecruitmentRow) => talkState({ status: a.status, decidedAt: a.decided_at, withdrawn: a.shared_name === null, erased: row.erased_at !== null })

export async function requireTalk(request: Request, applicationId: string, sending = false): Promise<Talk | { response: NextResponse }> {
  // 入口が閉じているあいだは、本人が読むことだけを通す。書くことと、団体の側(requireRecruiter)は断る
  const closed = sending ? closedResponse() : null
  if (closed) return { response: closed }
  const auth = await requireApplicant(request)
  if ('response' in auth) return auth
  const found = await loadApplication(applicationId)
  const mine = found?.application.user_id === auth.userId
  const allowed = mine ? await requireApplicant(request, sending) : await requireRecruiter(request, found?.row.organization_id ?? NOBODY)
  if ('response' in allowed) return allowed
  if (!found) return { response: refuse('NOT_FOUND') }
  const state = stateOf(found.application, found.row)
  if (state === 'NONE') return { response: refuse('NOT_FOUND') }
  // 止まった団体は読めないので、本人が書いても届かない
  const open = closedResponse() === null && state === 'OPEN' && (!mine || (await listed(found.row.organization_id)))
  return { userId: auth.userId, side: mine ? 'PERSON' : 'ORGANIZATION', ...found, open }
}

async function listed(organizationId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('organizations').select('status, vetting_status, application').eq('id', organizationId).maybeSingle()
  if (error) throw error
  return data !== null && isListedSupporter(data as { status: string; vetting_status: string; application: unknown })
}

// own: こちらの側が書いた / mine: 自分が書いた(団体では、ほかのメンバーが書いた文と分ける)
export type TalkMessage = { id: string; own: boolean; mine: boolean; content: string; createdAt: string }
export async function listMessages(talk: Talk, after: string | null): Promise<TalkMessage[]> {
  type Row = { id: string; sender_user_id: string; side: Side; content: string; created_at: string }
  const rows = await allPages<Row>((from, to) => {
    const q = supabaseAdmin.from('recruitment_messages').select('id, sender_user_id, side, content, created_at').eq('application_id', talk.application.id)
    return (after ? q.gt('created_at', after) : q).order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, to)
  })
  return rows.map((m) => ({ id: m.id, own: m.side === talk.side, mine: m.sender_user_id === talk.userId, content: m.content, createdAt: m.created_at }))
}

export function sendMessage(talk: Talk, content: string, key: string | null): Promise<{ id: string }> {
  return insertOnce('recruitment_messages', { application_id: talk.application.id, sender_user_id: talk.userId, side: talk.side, content }, key, () => tellOther(talk))
}

// 相手に知らせる。団体の側は、募集を出した人と、このやりとりに書いた人のうち、今もメンバーの人。だれもいなければ管理者全員
async function tellOther({ userId, side, application, row }: Talk): Promise<void> {
  if (side === 'ORGANIZATION') {
    await notifyUsers([application.user_id], 'RECRUIT_MESSAGE', `/support/applications/${application.id}`)
    return
  }
  const [members, writers] = await Promise.all([
    supabaseAdmin.from('organization_memberships').select('user_id, role').eq('organization_id', row.organization_id).eq('status', 'ACTIVE'),
    supabaseAdmin.from('recruitment_messages').select('sender_user_id').eq('application_id', application.id).eq('side', 'ORGANIZATION').limit(1000),
  ])
  if (members.error || writers.error) throw members.error ?? writers.error
  const involved = new Set([row.created_by_user_id, ...(writers.data ?? []).map((m) => m.sender_user_id as string)])
  const others = ((members.data ?? []) as { user_id: string; role: string }[]).filter((m) => m.user_id !== userId)
  const to = others.filter((m) => involved.has(m.user_id))
  await notifyUsers((to.length > 0 ? to : others.filter((m) => m.role === 'OWNER')).map((m) => m.user_id), 'RECRUIT_MESSAGE', `/support/org/${row.organization_id}/recruitments/${row.id}/applications/${application.id}`)
}

// やりとりの一覧。1 通でも書いたやりとりを、新しい順に。name は相手(団体の名前か、応募した人の本名)
export type TalkItem = { id: string; recruitmentId: string; title: string; name: string; waiting: boolean; last: { at: string; preview: string; own: boolean; mine: boolean } }
export async function listTalks(viewer: { side: 'PERSON'; userId: string } | { side: 'ORGANIZATION'; userId: string; organizationId: string }): Promise<TalkItem[]> {
  const { data, error } = await supabaseAdmin.rpc('recruitment_last_messages', { p_user_id: viewer.side === 'PERSON' ? viewer.userId : null, p_organization_id: viewer.side === 'ORGANIZATION' ? viewer.organizationId : null })
  if (error) throw error
  const last = data as { application_id: string; side: Side; content: string; at: string }[]
  const applications = new Map((await loadApplications(last.map((m) => m.application_id))).map((a) => [a.id, a]))
  const rows = await loadRecruitments([...new Set([...applications.values()].map((a) => a.recruitment_id))])
  const items = await recruitmentItems(rows, new Map())
  const mine = await writtenBy(viewer.userId, last)
  return last.flatMap((m) => {
    const a = applications.get(m.application_id)
    const [row, item] = [rows.find((r) => r.id === a?.recruitment_id), items.find((r) => r.id === a?.recruitment_id)]
    if (!a || !row || !item || stateOf(a, row) === 'NONE') return []
    return [{
      id: a.id, recruitmentId: row.id, title: item.title, name: viewer.side === 'PERSON' ? item.organizationName : a.shared_name ?? '',
      // こちらが返す番の印は、手伝いが済むまで
      waiting: a.status === 'CONFIRMED' && m.side !== viewer.side,
      last: { at: m.at, preview: previewText(m.content), own: m.side === viewer.side, mine: mine.has(m.application_id) },
    }]
  })
}

// 最後の文を、この人が書いたやりとり(応募の id)。DB の関数は書いた人を返さないので、応募と時刻で引き直す
async function writtenBy(userId: string, last: readonly { application_id: string; at: string }[]): Promise<Set<string>> {
  const CHUNK = 50
  const found = await Promise.all(Array.from({ length: Math.ceil(last.length / CHUNK) }, async (_, i) => {
    const chunk = last.slice(i * CHUNK, (i + 1) * CHUNK)
    const { data, error } = await supabaseAdmin.from('recruitment_messages').select('application_id, created_at').eq('sender_user_id', userId)
      .in('application_id', chunk.map((m) => m.application_id)).in('created_at', chunk.map((m) => m.at))
    if (error) throw error
    return (data ?? []).filter((m) => chunk.some((l) => l.application_id === m.application_id && Date.parse(l.at) === Date.parse(m.created_at as string))).map((m) => m.application_id as string)
  }))
  return new Set(found.flat())
}
