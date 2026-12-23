// 退会で消すものの漏れを防ぐ(#224)。相談と利用者の列、相談に付く表は、ここで「消す」か「残す」のどちらかに入れる。
// 移行の SQL から今の列と表を集め、どちらにも入っていないものがあれば落ちる。新しい列や表を足した人が、退会のときにどうするかを決める。
// 「消す」に入れたものは、いちばん新しい退会の関数(migrations/v2_28)が本当に消しているかも見る。
// 残すものの根拠は、プライバシーポリシー 第12条2項と利用規約 第7条3項
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(__dirname, '../../migrations')
const read = (f: string) => readFileSync(join(DIR, f), 'utf8').replace(/^\s*--.*$/gm, '')
const baseline = read(readdirSync(DIR).find((f) => f.startsWith('000_baseline'))!).replaceAll('"', '').replaceAll('public.', '')
const v2 = readdirSync(DIR).filter((f) => f.startsWith('v2_') && f.endsWith('.sql')).sort().map((f) => read(f).replaceAll('public.', ''))
const all = [baseline, ...v2]

function columnsOf(table: string): Set<string> {
  const created = baseline.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(\\n([\\s\\S]*?)\\n\\);`))
  assert.ok(created, table)
  const columns = new Set(created[1].split('\n').map((l) => l.trim().split(' ')[0]).filter((w) => w !== 'CONSTRAINT'))
  for (const sql of v2) {
    for (const [, body] of sql.matchAll(new RegExp(`ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${table}\\s([\\s\\S]*?);`, 'g'))) {
      for (const [, name] of body.matchAll(/ADD COLUMN (?:IF NOT EXISTS )?(\w+)/g)) columns.add(name)
      for (const [, name] of body.matchAll(/DROP COLUMN (?:IF EXISTS )?(\w+)/g)) columns.delete(name)
    }
  }
  return columns
}

// 相談(cases)を指す表
function tablesOnCases(): Set<string> {
  const tables = new Set<string>()
  for (const sql of all) {
    for (const [, name, body] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+) \(\n([\s\S]*?)\n\);/g)) if (/REFERENCES cases\s*\(/.test(body)) tables.add(name)
    for (const [, name, body] of sql.matchAll(/ALTER TABLE (?:ONLY )?(\w+)\s([\s\S]*?);/g)) if (/REFERENCES cases\s*\(/.test(body)) tables.add(name)
  }
  return tables
}

const withdrawal = v2.findLast((sql) => /FUNCTION withdraw_person\(/.test(sql))!
const functionBody = (name: string) => withdrawal.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`))![1]
const erase = functionBody('erase_consultations')
const person = functionBody('withdraw_person')
const updateOf = (body: string, table: string) => [...body.matchAll(new RegExp(`UPDATE ${table}\\s+SET ([\\s\\S]*?);`, 'g'))].map((m) => m[1]).join('\n')
const sets = (sql: string, column: string, value: string) => new RegExp(`(^|[\\s,])${column} = ${value}`).test(sql)

const CASE_ERASED: Record<string, string> = {
  title: "''", description_free: "''", intake_qna: '\\(SELECT', ai_sdg_suggestion: 'NULL', sensitive_reasons: "'{}'",
  region_country: 'NULL', region_area: 'NULL', region_code: 'NULL', municipality_code: 'NULL', entry_code: 'NULL',
}
// 集計に要るもの(種類・状態・日時・機微と 18 歳未満の印・言語・対象の人数)と、だれの相談かを内部の番号だけで指すもの
const CASE_KEPT = [
  'id', 'display_id', 'owner_user_id', 'assignee_user_id', 'subject_type', 'subject_organization_id', 'proxy_organization_id', 'proxy_by_user_id', 'proxy_consented_at',
  'status', 'visibility', 'urgency', 'is_sensitive', 'is_minor', 'locale', 'entry_channel', 'affected_population', 'consultee_withdrawn_at',
  'created_at', 'updated_at', 'started_at', 'resolved_at', 'supporter_resolved_at', 'escalated_at', 'suggestions_generated_at', 'messages_expire_at',
]
// 'DELETE' = 行ごと消す / 列の並び = 行は残してその列の文を消す / 'KEEP' = 残す
const CASE_TABLES: Record<string, 'DELETE' | 'KEEP' | string[]> = {
  messages: 'DELETE', case_addenda: 'DELETE', case_translations: 'DELETE', case_suggestions: 'DELETE', case_handover_codes: 'DELETE', case_internal_notes: 'DELETE',
  offers: ['message', 'withdrawal_reason'], coordinator_nudges: ['message'], case_referrals: ['note'], case_indicators: ['reason'], ratings: ['comment'],
  // 解決した相談の要約は残す約束。ほかは、文を持たない(番号・日時・言葉の種類だけ)
  case_summaries: 'KEEP', contributions: 'KEEP', supporter_badges: 'KEEP', coordinator_recruits: 'KEEP', contact_disclosures: 'KEEP',
}
const USER_ERASED = [
  'supporter_type', 'real_name', 'email', 'phone', 'organization_name', 'region_country', 'postal_code', 'prefecture', 'address_structured', 'bio', 'social_links',
  'sos_region_code', 'gender', 'birth_date', 'age_years', 'age_base_date', 'region_code', 'municipality_code', 'translate_consent_at',
]
const USER_KEPT = [
  // display_name は「退会した人」に書き換える
  'id', 'auth_user_id', 'role', 'display_name', 'display_id', 'locale', 'is_suspended', 'withdrawn_at', 'auth_deleted_at', 'created_at', 'updated_at', 'onboarded_at',
  'must_change_password', 'is_featured', 'featured_order', 'parent_supporter_id', 'member_approved_at', 'is_legacy_supporter',
]

test('相談の列は、消すか残すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('cases')].sort(), [...Object.keys(CASE_ERASED), ...CASE_KEPT].sort())
  for (const [column, value] of Object.entries(CASE_ERASED)) assert.ok(sets(updateOf(erase, 'cases'), column, value), column)
})

test('相談に付く表は、消すか残すかをすべて決めてある', () => {
  assert.deepEqual([...tablesOnCases()].sort(), Object.keys(CASE_TABLES).sort())
  for (const [table, how] of Object.entries(CASE_TABLES)) {
    if (how === 'DELETE') assert.match(erase, new RegExp(`DELETE FROM ${table} WHERE case_id = ANY \\(p_case_ids\\)`), table)
    else if (how !== 'KEEP') for (const column of how) assert.ok(sets(updateOf(erase, table), column, "(NULL|'')"), `${table}.${column}`)
  }
})

test('利用者の列は、消すか残すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('users')].sort(), [...USER_ERASED, ...USER_KEPT].sort())
  for (const column of USER_ERASED) assert.ok(sets(updateOf(person, 'users'), column, 'NULL'), column)
})

test('消した相談と退会した人に書き戻させない trigger は、消す列をすべて守る', () => {
  const guard = functionBody('keep_erased_case_empty')
  for (const column of Object.keys(CASE_ERASED)) assert.match(guard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
  const personGuard = functionBody('keep_withdrawn_person_empty')
  for (const column of ['display_name', 'withdrawn_at', ...USER_ERASED]) assert.match(personGuard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
})
