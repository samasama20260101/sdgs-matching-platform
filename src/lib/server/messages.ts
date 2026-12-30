import 'server-only'

// やりとり(相談する側と、選ばれた支え手だけ)。中身は DB にだけ置き、知らせには書かない
import { supabaseAdmin } from '@/lib/supabase/server'
import { namesIndividual } from '@/lib/domain/individualName'
import type { CaseAccess } from './caseAccess'
import { photoOfferIds } from './individualIdentity'
import { insertOnce } from './submission'

export const MESSAGE_MAX = 2000
const READ_ONLY_STATUSES = new Set(['RESOLVED', 'CLOSED', 'CANCELLED'])

export type ThreadMessage = {
  id: string
  kind: 'USER' | 'SYSTEM'
  content: string
  system: { key: string; params: Record<string, string> } | null
  mine: boolean
  side: 'CONSULTEE' | 'SUPPORTER'
  // 団体の名前と、書いた人の名前。書いた人が退会していれば名前は入らず、画面が「退会した人」を足す
  senderLabel: string
  senderWithdrawn: boolean
  // 本名で書いた個人の支え手に顔写真があれば、その申し出の id(/api/cases/[id]/offers/[offerId]/photo で読む。#178)。自分の文は null
  senderPhotoOfferId: string | null
  originalLanguage: string | null
  translation: string | null
  createdAt: string
}

type MessageRow = {
  id: string
  sender_user_id: string
  sender_organization_id: string | null
  sender_display_name_snapshot: string | null
  sender_organization_name_snapshot: string | null
  sender_role_snapshot: string | null
  content: string
  message_type: 'USER' | 'SYSTEM'
  original_language: string | null
  created_at: string
}

export function isThreadOpen(status: string) {
  return !READ_ONLY_STATUSES.has(status)
}

export function parseSystemMessage(content: string): { key: string; params: Record<string, string> } | null {
  try {
    const v = JSON.parse(content) as { key?: unknown; params?: unknown }
    if (typeof v.key !== 'string') return null
    return { key: v.key, params: v.params && typeof v.params === 'object' ? (v.params as Record<string, string>) : {} }
  } catch {
    return null
  }
}

// after を渡すと、その時刻より後のものだけを返す(20 秒ごとの読み直し。決まりは domain/thread.ts)
export async function listThread(access: CaseAccess, userId: string, lang: string | null, after: string | null = null): Promise<ThreadMessage[]> {
  let q = supabaseAdmin
    .from('messages')
    .select('id, sender_user_id, sender_organization_id, sender_display_name_snapshot, sender_organization_name_snapshot, sender_role_snapshot, content, message_type, original_language, created_at')
    .eq('case_id', access.caseRow.id)
  if (after) q = q.gt('created_at', after)
  // 新しい 500 件を取ってから古い順に並べ直す(古い順で 500 件に切ると、新しいメッセージが出なくなる)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  const rows = ((data ?? []) as MessageRow[]).reverse()
  const photos = await photoOfferIds(access.caseRow.id, rows.filter((r) => namesIndividual(r) && r.sender_user_id !== userId).map((r) => r.sender_user_id))
  let translations = new Map<string, string>()
  if (lang && rows.length > 0) {
    const { data: tr } = await supabaseAdmin
      .from('message_translations')
      .select('message_id, content')
      .eq('language', lang)
      .in('message_id', rows.map((r) => r.id))
    translations = new Map((tr ?? []).map((t) => [t.message_id as string, t.content as string]))
  }
  return rows.map((r) => {
    const side: ThreadMessage['side'] = r.sender_role_snapshot === 'SUPPORTER' ? 'SUPPORTER' : 'CONSULTEE'
    const label = side === 'SUPPORTER'
      ? [r.sender_organization_name_snapshot, r.sender_display_name_snapshot].filter(Boolean).join(' ')
      : r.sender_display_name_snapshot ?? ''
    return {
      id: r.id,
      kind: r.message_type,
      content: r.message_type === 'SYSTEM' ? '' : r.content,
      system: r.message_type === 'SYSTEM' ? parseSystemMessage(r.content) : null,
      mine: r.sender_user_id === userId,
      side,
      senderLabel: label,
      // 支え手が退会したときに withdraw_person が名前を消す(migrations/v2_29)
      senderWithdrawn: r.message_type === 'USER' && r.sender_display_name_snapshot === null,
      senderPhotoOfferId: namesIndividual(r) ? photos.get(r.sender_user_id) ?? null : null,
      originalLanguage: r.original_language,
      translation: translations.get(r.id) ?? null,
      createdAt: r.created_at,
    }
  })
}

// submissionKey が同じ文がもう入っていれば、入れずにその文の番号を返す。notify(相手への知らせ)は、文を入れた 1 回だけ動く
export async function postUserMessage(access: CaseAccess, userId: string, content: string, submissionKey: string | null, notify: () => Promise<unknown>): Promise<string> {
  // 送る人の呼び名・言語と、画面に出す名前(団体名・個人の支え手の本名・会社と地域の団体名)を並べて読む
  const nameQuery = access.role === 'SUPPORTER' && access.organizationId
    ? supabaseAdmin.from('organizations').select('name').eq('id', access.organizationId).maybeSingle()
    : access.role === 'SUPPORTER'
      ? supabaseAdmin.from('supporter_profiles').select('real_name').eq('user_id', userId).maybeSingle()
      : access.caseRow.subject_organization_id
        // 会社・地域の相談は団体の名前で出す(担当者の呼び名は出さない、盤 16)
        ? supabaseAdmin.from('organizations').select('name').eq('id', access.caseRow.subject_organization_id).maybeSingle()
        : null
  const [{ data: me, error: meErr }, named] = await Promise.all([
    supabaseAdmin.from('users').select('display_name, locale').eq('id', userId).single(),
    nameQuery ?? Promise.resolve(null),
  ])
  if (meErr) throw meErr
  const found = (named?.data ?? null) as { name?: string; real_name?: string } | null
  let organizationName: string | null = null
  let displayName = me.display_name as string
  if (access.role === 'SUPPORTER' && access.organizationId) organizationName = found?.name ?? null
  else if (access.role === 'SUPPORTER') displayName = found?.real_name ?? displayName
  else if (access.caseRow.subject_organization_id) displayName = found?.name ?? displayName
  const row = await insertOnce('messages', {
    case_id: access.caseRow.id,
    sender_user_id: userId,
    sender_organization_id: access.role === 'SUPPORTER' ? access.organizationId : null,
    sender_display_name_snapshot: displayName,
    sender_organization_name_snapshot: organizationName,
    sender_role_snapshot: access.role === 'SUPPORTER' ? 'SUPPORTER' : 'CONSULTEE',
    content,
    message_type: 'USER',
    original_language: me.locale as string,
  }, submissionKey, async () => {
    await supabaseAdmin.from('cases').update({ updated_at: new Date().toISOString() }).eq('id', access.caseRow.id)
    await notify()
  })
  return row.id
}
