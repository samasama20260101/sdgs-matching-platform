import 'server-only'

import { supabaseAdmin } from '@/lib/supabase/server'
import { consentStatus, type ConsentRow } from '@/lib/domain/consents'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '@/lib/validation/person'

// 同意を記録する(版ごとに1行。同じ版にもう一度同意しても増えない)
export async function recordConsents(userId: string) {
  const { error } = await supabaseAdmin.from('user_consents').upsert(
    [
      { user_id: userId, document: 'TERMS', version: CURRENT_TERMS_VERSION },
      { user_id: userId, document: 'PRIVACY', version: CURRENT_PRIVACY_VERSION },
    ],
    { onConflict: 'user_id,document,version', ignoreDuplicates: true },
  )
  if (error) throw error
}

// やりとりの訳の同意を付ける・止める(利用規約 第5条5項)。変わったときだけ書き、履歴を残す
export async function setTranslateConsent(userId: string, agree: boolean) {
  const base = supabaseAdmin.from('users').update({ translate_consent_at: agree ? new Date().toISOString() : null }).eq('id', userId)
  const { data, error } = await (agree ? base.is('translate_consent_at', null) : base.not('translate_consent_at', 'is', null)).select('id')
  if (error) throw error
  if ((data ?? []).length === 0) return
  const { error: logError } = await supabaseAdmin.from('audit_logs').insert({ actor_user_id: userId, action: 'person.translate_consent', target_table: 'users', target_id: userId, metadata: { agree } })
  if (logError) throw logError
}

// 出した人が今の利用規約とプライバシーポリシーに同意している相談だけを残す(毎日の処理が AI に送る前に使う)。
// 代理の相談で本人がまだ引き継いでいないもの(owner がいない)は、登録のときに本人の同意を得ているので残す。読めないときは送らない
export async function withCurrentConsent<T extends { owner_user_id: string | null }>(cases: readonly T[]): Promise<T[]> {
  const owners = [...new Set(cases.flatMap((c) => (c.owner_user_id ? [c.owner_user_id] : [])))]
  if (owners.length === 0) return [...cases]
  const { data, error } = await supabaseAdmin.from('user_consents').select('user_id, document, version').in('user_id', owners).in('document', ['TERMS', 'PRIVACY'])
  if (error) console.error('[consents] owners:', error)
  const rows = new Map<string, ConsentRow[]>()
  for (const r of data ?? []) rows.set(r.user_id as string, [...(rows.get(r.user_id as string) ?? []), { document: r.document as string, version: r.version as string }])
  return cases.filter((c) => c.owner_user_id === null || consentStatus(rows.get(c.owner_user_id) ?? []).terms)
}

export async function recordSupporterConsent(userId: string) {
  const { error } = await supabaseAdmin.from('user_consents').upsert(
    [{ user_id: userId, document: 'SUPPORTER_TERMS', version: CURRENT_SUPPORTER_TERMS_VERSION }],
    { onConflict: 'user_id,document,version', ignoreDuplicates: true },
  )
  if (error) throw error
}
