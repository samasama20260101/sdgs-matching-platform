import 'server-only'

// 社会貢献の記録の公開(支え手向け利用規約 第6条7項・8項、プライバシーポリシー 第9条2項・第12条3項)。
// 行があるあいだだけ公開。止めると行を消し、もう一度公開すると別の番号になる(前に渡した URL は生き返らない)。
// 退会・利用の停止・18歳未満への変更では、DB の trigger が行を消す(migrations/v2_40)
import { randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { canSupportAtAge, currentAge, todayInTokyo } from '@/lib/domain/age'
import { hasRecord, isRecordToken, publicRecord, type PublicRecord } from '@/lib/domain/contributionRecord'
import { loadContributions, loadOpenCaseIds } from './contributions'

export async function publicationToken(userId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('record_publications').select('token').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return (data?.token as string | undefined) ?? null
}

// すでに公開していれば、同じ番号を返す(同時に 2 回押しても 1 つ)
export async function publishRecord(userId: string): Promise<string> {
  const { error } = await supabaseAdmin.from('record_publications').upsert({ user_id: userId, token: randomBytes(16).toString('base64url') }, { onConflict: 'user_id', ignoreDuplicates: true })
  if (error) throw error
  const token = await publicationToken(userId)
  if (!token) throw new Error('公開の行が入らなかった')
  return token
}

export async function unpublishRecord(userId: string): Promise<void> {
  const { error } = await supabaseAdmin.from('record_publications').delete().eq('user_id', userId)
  if (error) throw error
}

// 公開ページに出す中身。止めた・退会した・もともと無い・形の違う番号は、どれも null(見分けられない)。だれの記録かは返さない
export async function findPublishedRecord(token: string): Promise<PublicRecord | null> {
  if (!isRecordToken(token)) return null
  const { data: publication, error } = await supabaseAdmin.from('record_publications').select('user_id').eq('token', token).maybeSingle()
  if (error) throw error
  if (!publication) return null
  const userId = publication.user_id as string
  // 行を消し損ねても出さないように、開くたびに本人の状態も確かめる
  const { data: user, error: userError } = await supabaseAdmin.from('users').select('role, is_suspended, withdrawn_at, age_years, age_base_date').eq('id', userId).maybeSingle()
  if (userError) throw userError
  if (!user || user.role !== 'PERSON' || user.is_suspended || user.withdrawn_at) return null
  if (!canSupportAtAge(currentAge(user.age_years as number | null, user.age_base_date as string | null, todayInTokyo()))) return null
  const rows = await loadContributions(userId)
  const record = publicRecord(rows, await loadOpenCaseIds(rows))
  return hasRecord(record) ? record : null
}
