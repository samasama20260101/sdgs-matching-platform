// 退会で消すもの・残すものの決め忘れを防ぐ(#224)。相談と利用者の列、相談に付く表は、ここで「残す」「消す」「登録情報だけ消す」のどれかに入れる。
// 移行の SQL から今の列と表を集め、どれにも入っていないものがあれば落ちる。新しい列や表を足した人が、退会のときにどうするかを決める。
// いちばん新しい退会の関数(migrations/v2_29)が、「消す」ものを本当に消し、「残す」ものに触っていないかも見る。
// 相談の中身と社会貢献の記録は残す(2026-12-25 の会議で、消すから逆にした)。残した中身を運営のほかに見せないことは withdrawnCaseHidden.test.ts が見る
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
const functionBody = (name: string, sql = withdrawal) => sql.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`))![1]
const consultations = functionBody('withdraw_consultations')
const person = functionBody('withdraw_person')
const updateOf = (body: string, table: string) => [...body.matchAll(new RegExp(`UPDATE ${table}\\s+SET ([\\s\\S]*?);`, 'g'))].map((m) => m[1]).join('\n')
const sets = (sql: string, column: string, value: string) => new RegExp(`(^|[\\s,])${column} = ${value}`).test(sql)

// 相談の列。残す: 相談の中身と、状態・日時・印・だれの相談かを指す内部の番号
const CASE_KEPT = [
  'title', 'description_free', 'ai_sdg_suggestion', 'sensitive_reasons', 'region_country', 'region_area', 'region_code', 'municipality_code',
  'id', 'display_id', 'owner_user_id', 'assignee_user_id', 'subject_type', 'subject_organization_id', 'proxy_organization_id', 'proxy_by_user_id', 'proxy_consented_at',
  'status', 'visibility', 'urgency', 'is_sensitive', 'is_minor', 'locale', 'entry_channel', 'affected_population', 'consultee_withdrawn_at',
  'created_at', 'updated_at', 'started_at', 'resolved_at', 'supporter_resolved_at', 'escalated_at', 'suggestions_generated_at', 'messages_expire_at',
]
const CASE_ERASED: Record<string, string> = { entry_code: 'NULL' }
// 登録情報だけ消す: 残す項目を選んで作り直す
const CASE_PARTLY: Record<string, string> = { intake_qna: '\\(\\s*SELECT' }
// 退会のときに書き換えるが、中身ではないもの
const CASE_STAMPED = ['status', 'consultee_withdrawn_at', 'updated_at']

// intake_qna の項目。残す項目だけを SQL に書き、書いていない項目は消える
const INTAKE_KEPT = ['version', 'locale', 'indicators', 'indicator_texts', 'indicator_source', 'since', 'wish', 'qa', 'qa_ids', 'disaster']
// proxy_display_name = 代理の登録で聞いた本人の呼び名 / photos = v1 の災害の相談の写真(location は disaster の中から消す)
const INTAKE_ERASED = ['proxy_display_name', 'photos']

// 相談に付く表。'KEEP' = 残す / 'DELETE' = 行ごと消す / 列の並び = 行は残し、その列(登録情報)だけ消す
const CASE_TABLES: Record<string, 'DELETE' | 'KEEP' | string[]> = {
  messages: ['sender_display_name_snapshot'],
  // 引き継ぎコードは使えなくする。v1 の内部メモは、支え手が氏名や連絡先を見ながら書いたもの
  case_handover_codes: 'DELETE', case_internal_notes: 'DELETE',
  case_addenda: 'KEEP', case_translations: 'KEEP', case_suggestions: 'KEEP', offers: 'KEEP', coordinator_nudges: 'KEEP', case_referrals: 'KEEP', case_indicators: 'KEEP', ratings: 'KEEP',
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

const setColumns = (sql: string) => [...sql.matchAll(/(?:^|,)\s*(\w+) = /g)].map((m) => m[1])

test('相談の列は、残すか消すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('cases')].sort(), [...CASE_KEPT, ...Object.keys(CASE_ERASED), ...Object.keys(CASE_PARTLY)].sort())
  const update = updateOf(consultations, 'cases')
  for (const [column, value] of Object.entries({ ...CASE_ERASED, ...CASE_PARTLY })) assert.ok(sets(update, column, value), column)
  // 残すと決めた列を書き換えていない
  const assigned = update.slice(0, update.lastIndexOf('WHERE'))
  for (const column of CASE_KEPT.filter((c) => !CASE_STAMPED.includes(c))) assert.ok(!sets(assigned, column, ''), column)
})

test('相談フォームの項目(intake_qna)は、残すか消すかをすべて決めてある', () => {
  const kept = consultations.match(/WHERE key IN \(([^)]*)\)/)![1].match(/\w+/g)!
  assert.deepEqual(kept.sort(), [...INTAKE_KEPT].sort())
  assert.match(consultations, /WHEN key = 'disaster' AND jsonb_typeof\(value\) = 'object' THEN value - 'location'/)
  // 今のコードが書き込む項目
  const src = join(__dirname, '../../src')
  const written = ['app/api/cases/route.ts', 'app/api/support/proxy/route.ts', 'app/api/cases/[id]/addenda/route.ts', 'lib/server/caseAi.ts'].flatMap((f) => {
    const blocks = [...readFileSync(join(src, f), 'utf8').matchAll(/intake_qna: \{([\s\S]*?)\}/g)].map((m) => m[1])
    assert.ok(blocks.length > 0, f)
    return blocks.flatMap((block) => [...block.matchAll(/(?:^|[,\n])\s*(\w+):/g)].map((m) => m[1]))
  })
  for (const key of ['version', 'since', 'proxy_display_name']) assert.ok(written.includes(key), `書き込む項目を読み取れていない: ${key}`)
  for (const key of written) assert.ok([...INTAKE_KEPT, ...INTAKE_ERASED].includes(key), key)
})

test('相談に付く表は、残すか消すかをすべて決めてある', () => {
  assert.deepEqual([...tablesOnCases()].sort(), Object.keys(CASE_TABLES).sort())
  for (const [table, how] of Object.entries(CASE_TABLES)) {
    if (how === 'DELETE') assert.match(consultations, new RegExp(`DELETE FROM ${table} WHERE case_id = ANY \\(p_case_ids\\)`), table)
    else assert.doesNotMatch(consultations + person, new RegExp(`DELETE FROM ${table}\\b`), table)
    if (Array.isArray(how)) for (const column of how) assert.ok(sets(updateOf(consultations, table), column, 'NULL'), `${table}.${column}`)
  }
  // 残す表で書き換えてよいのは、申し出とつなぎ先の状態だけ
  assert.deepEqual([...new Set(setColumns(updateOf(consultations, 'offers')))].sort(), ['declined_at', 'declined_by_user_id', 'status', 'updated_at'])
  assert.deepEqual(setColumns(updateOf(consultations, 'case_referrals')), ['status'])
  for (const table of ['case_addenda', 'case_translations', 'case_suggestions', 'coordinator_nudges', 'case_indicators', 'ratings', 'case_summaries', 'contributions', 'supporter_badges']) {
    assert.doesNotMatch(consultations + person, new RegExp(`UPDATE ${table}\\b`), table)
  }
})

test('利用者の列は、消すか残すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('users')].sort(), [...USER_ERASED, ...USER_KEPT].sort())
  for (const column of USER_ERASED) assert.ok(sets(updateOf(person, 'users'), column, 'NULL'), column)
})

test('退会したあとに書き換えさせない trigger は、相談の中身と、消した利用者の列をすべて守る', () => {
  const guard = functionBody('freeze_withdrawn_case')
  for (const column of ['title', 'description_free', 'ai_sdg_suggestion', 'sensitive_reasons', 'region_country', 'region_area', 'region_code', 'municipality_code', 'consultee_withdrawn_at', ...Object.keys(CASE_ERASED), ...Object.keys(CASE_PARTLY)]) {
    assert.match(guard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
  }
  // 利用者の側の trigger は v2_28 のまま
  const personGuard = functionBody('keep_withdrawn_person_empty', v2.findLast((sql) => /FUNCTION keep_withdrawn_person_empty\(/.test(sql))!)
  for (const column of ['display_name', 'withdrawn_at', ...USER_ERASED]) assert.match(personGuard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
})
