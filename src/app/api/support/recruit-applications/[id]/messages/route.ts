// 支える｜手伝いの参加が決まった人と、募集した団体のやりとり(#242)。応募した本人と、団体の今のメンバーだけ。
// GET ?after=<日時>: その時刻より後のものだけ(画面の 20 秒ごとの読み直し) / POST { content }(Idempotency-Key で二重に送らない)
import { NextResponse } from 'next/server'
import { cleanText, RECRUITMENT_MESSAGE_MAX } from '@/lib/domain/recruitment'
import { parseThreadAfter } from '@/lib/domain/thread'
import { allowedByRateLimit } from '@/lib/server/rateLimit'
import { recruitmentItems, refuse, serverError } from '@/lib/server/recruitments'
import { listMessages, requireTalk, sendMessage } from '@/lib/server/recruitmentThread'
import { findSubmitted, submissionKeyOf } from '@/lib/server/submission'

type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Context) {
  const { id } = await params
  try {
    const talk = await requireTalk(request, id)
    if ('response' in talk) return talk.response
    const [messages, [item]] = await Promise.all([listMessages(talk, parseThreadAfter(new URL(request.url).searchParams.get('after'))), recruitmentItems([talk.row], new Map())])
    return NextResponse.json({
      open: talk.open,
      messages,
      recruitment: { id: item.id, title: item.title, dateKind: item.dateKind, heldOn: item.heldOn, startsAt: item.startsAt, endsAt: item.endsAt },
      // 相手の名前。団体のメンバーの名前は、応募した人に見せない
      name: talk.side === 'PERSON' ? item.organizationName : talk.application.shared_name,
    })
  } catch (e) {
    return serverError('messages', e)
  }
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params
  try {
    const talk = await requireTalk(request, id, true)
    if ('response' in talk) return talk.response
    const body = (await request.json().catch(() => null)) as { content?: unknown } | null
    const content = cleanText(body?.content, RECRUITMENT_MESSAGE_MAX, true)
    if (content === null) return refuse('INVALID')
    const key = await submissionKeyOf(request, 'recruitment-message', talk.userId, { applicationId: talk.application.id, content })
    const before = await findSubmitted('recruitment_messages', key)
    if (before) return NextResponse.json({ id: before.id })
    if (!talk.open) return refuse('TALK_CLOSED')
    if (!(await allowedByRateLimit({ bucket: 'recruit-message', windowSeconds: 60 * 60, max: 60 }, talk.userId, true))) return refuse('RATE_LIMIT')
    return NextResponse.json({ id: (await sendMessage(talk, content, key)).id })
  } catch (e) {
    // 確かめたあとに、参加の取り消し・退会・片付けがあった(DB の refuse_closed_recruitment_message)
    if (/\bCLOSED\b/.test((e as { message?: string }).message ?? '')) return refuse('TALK_CLOSED')
    return serverError('send message', e)
  }
}
