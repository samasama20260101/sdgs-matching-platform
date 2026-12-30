// 個人の支え手が確かめた電話番号を、いつから使っているか(#241。supporter_profiles の phone_key・phone_key_at、v2_31)。
// SMS でログインし直した人が、今のメールアドレスで確かめずにアドレスを変えてよいかの判定(src/lib/domain/accountEmail.ts の checkRelogin)に使う。
// 番号は画面から Auth を直接呼んで替えられるので、Auth の今の番号と一致するときだけ、記録した日時を使う
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase/server'
import { keyedHash } from '@/lib/server/keyedHash'

export type PhoneRecord = { phone_key?: string | null; phone_key_at?: string | null }

// 今の番号を使い始めた日時。記録と違う番号・記録がないときは null(前からとは見なさない)
export async function phoneNumberSince(record: PhoneRecord | null, phone: string | null | undefined): Promise<string | null> {
  if (!record?.phone_key || !phone) return null
  return record.phone_key === (await keyedHash('supporter-phone', phone)) ? record.phone_key_at ?? null : null
}

// 記録に書く値。今の番号がもう記録されていれば null(確かめ直しても、使い始めた日時は変えない)。
// 記録がない・番号が違うときは、いまを使い始めにする
export async function phoneRecordToSave(record: PhoneRecord | null, phone: string): Promise<{ phone_key: string; phone_key_at: string } | null> {
  if (await phoneNumberSince(record, phone)) return null
  return { phone_key: await keyedHash('supporter-phone', phone), phone_key_at: new Date().toISOString() }
}

export async function savePhoneRecord(userId: string, values: { phone_key: string; phone_key_at: string }): Promise<void> {
  const { error } = await supabaseAdmin.from('supporter_profiles').update(values).eq('user_id', userId)
  if (error) throw error
}
