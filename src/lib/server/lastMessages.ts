import 'server-only'

// 相談ごとの最後のメッセージ(やりとりの一覧とホームの「あなたの番」に使う。運営の知らせ SYSTEM は数えない)
import { supabaseAdmin } from '@/lib/supabase/server'
import { previewText, type LastMessage, type TalkSide } from '@/lib/domain/talk'

// 1 回に渡す相談の数(問い合わせの URL が長くなりすぎないように)
const CHUNK = 50

export async function lastMessagesFor(caseIds: readonly string[], viewer: { userId: string; side: TalkSide }): Promise<Map<string, LastMessage>> {
  const result = new Map<string, LastMessage>()
  if (caseIds.length === 0) return result
  // 相談ごとに最後の1件を DB の関数で取る(migrations/v2_08。メッセージの多い相談がほかを押し出さない)
  const { data, error } = await supabaseAdmin.rpc('case_last_messages', { p_case_ids: [...caseIds] })
  if (error) throw error
  const rows = (data ?? []) as Record<string, unknown>[]
  const mine = await writtenBy(viewer.userId, rows.map((m) => ({ caseId: m.case_id as string, at: m.created_at as string })))
  for (const m of rows) {
    const id = m.case_id as string
    const side = m.sender_role_snapshot === 'SUPPORTER' ? 'SUPPORTER' : 'CONSULTEE'
    const person = m.sender_display_name_snapshot as string | null
    const organization = side === 'SUPPORTER' ? m.sender_organization_name_snapshot as string | null : null
    // 支え手どうしには、やりとりの画面と同じく、団体の名前と書いた人の名前を出す。
    // 相談する側の一覧は団体の名前だけにし、書いたメンバーが退会しても団体の名前のままにする
    const full = viewer.side === 'SUPPORTER' || organization === null
    result.set(id, {
      at: m.created_at as string,
      preview: previewText(String(m.content ?? '')),
      side,
      mine: mine.has(keyOf(id, m.created_at as string)),
      senderName: (full ? [organization, person].filter(Boolean).join(' ') : organization) || null,
      senderWithdrawn: full && person === null,
      individual: side === 'SUPPORTER' && m.sender_organization_name_snapshot === null,
    })
  }
  return result
}

const keyOf = (caseId: string, at: string) => `${caseId} ${Date.parse(at)}`

// 最後のメッセージのうち、この人が書いたもの。DB の関数は書いた人を返さないので、相談と時刻で引き直す(読むのは自分が書いた文の時刻だけ)
async function writtenBy(userId: string, last: readonly { caseId: string; at: string }[]): Promise<Set<string>> {
  const chunks = Array.from({ length: Math.ceil(last.length / CHUNK) }, (_, i) => last.slice(i * CHUNK, (i + 1) * CHUNK))
  const found = await Promise.all(chunks.map(async (c) => {
    const { data, error } = await supabaseAdmin
      .from('messages')
      .select('case_id, created_at')
      .eq('sender_user_id', userId)
      .eq('message_type', 'USER')
      .in('case_id', c.map((m) => m.caseId))
      .in('created_at', c.map((m) => m.at))
    if (error) throw error
    return (data ?? []).map((m) => keyOf(m.case_id as string, m.created_at as string))
  }))
  return new Set(found.flat())
}
