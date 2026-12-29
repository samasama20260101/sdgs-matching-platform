// 退会で消すもの・残すものの決め忘れを防ぐ(#224)。相談と利用者の列、相談に付く表は、ここで「残す」「消す」「登録情報だけ消す」のどれかに入れる。
// 移行の SQL から今の列と表を集め、どれにも入っていないものがあれば落ちる。新しい列や表を足した人が、退会のときにどうするかを決める。
// いちばん新しい退会の関数(migrations/v2_29。v2_30 が作り直したものは v2_30)が、「消す」ものを本当に消し、「残す」ものに触っていないかも見る。
// 決まり(2026-12-25)。残した中身を運営のほかに見せないことは withdrawnCaseHidden.test.ts が見る。
//   いつも: やりとりと、支え手が書いた文、登録情報を消し、相談の題・本文・地域などと社会貢献の記録は残す
//   p_erase_contents のとき: 相談の題・本文なども消す(本人が選んだとき・今の規約に同意していないとき)
//   p_erase_records のとき: 社会貢献の記録も消す(今の規約に同意していないとき)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { consentStatus } from '../../src/lib/domain/consents'
import { withdrawErasure } from '../../src/lib/domain/withdraw'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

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
    for (const [, name, body] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+) \(\n([\s\S]*?)\n *\);/g)) if (/REFERENCES cases\s*\(/.test(body)) tables.add(name)
    for (const [, name, body] of sql.matchAll(/ALTER TABLE (?:ONLY )?(\w+)\s([\s\S]*?);/g)) if (/REFERENCES cases\s*\(/.test(body)) tables.add(name)
  }
  return tables
}

const withdrawal = v2.findLast((sql) => /FUNCTION withdraw_person\(/.test(sql))!
// 関数は、いちばん後ろの移行が作ったものを見る(退会の関数の一部だけを、あとの移行が作り直すことがある。#241)
const functionBody = (name: string) => {
  const bodies = v2.flatMap((sql) => [...sql.matchAll(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`, 'g'))].map((m) => m[1]))
  assert.ok(bodies.length > 0, name)
  return bodies.at(-1)!
}
// 「中身も消す」ときだけ動く所(IF … THEN 〜 END IF)と、いつも動く所に分ける
function split(body: string, flag: string): { always: string; erasing: string } {
  const [block, inside] = body.match(new RegExp(`IF ${flag} THEN([\\s\\S]*?)END IF;`)) ?? []
  assert.ok(block, flag)
  return { always: body.replace(block, ''), erasing: inside }
}
const { always: consultations, erasing: consultationsEraseCall } = split(functionBody('withdraw_consultations'), 'p_erase_contents')
// 相談の中身を消す所は 1 つ。退会のときと、退会したあとに本人が求めたとき(erase_withdrawn_case)の両方で使う
const consultationsErase = functionBody('erase_case_contents')
const { always: person, erasing: personErase } = split(functionBody('withdraw_person'), 'erase_records')
const updateOf = (body: string, table: string) => [...body.matchAll(new RegExp(`UPDATE ${table}\\s+SET ([\\s\\S]*?);`, 'g'))].map((m) => m[1]).join('\n')
const sets = (sql: string, column: string, value: string) => new RegExp(`(^|[\\s,])${column} = ${value}`).test(sql)

// 相談の中身の列。残し、p_erase_contents のときだけ消す(値 = 消したあとの値)
const CASE_CONTENTS: Record<string, string> = {
  title: "''", description_free: "''", ai_sdg_suggestion: 'NULL', sensitive_reasons: "'{}'",
  region_country: 'NULL', region_area: 'NULL', region_code: 'NULL', municipality_code: 'NULL',
  // 取り消すときに選んだ理由と、書いた文章(#241)
  cancel_reason: 'NULL', cancel_reason_note: 'NULL',
}
// いつも残す: 状態・日時・印・だれの相談かを指す内部の番号
const CASE_KEPT = [
  'id', 'display_id', 'owner_user_id', 'assignee_user_id', 'subject_type', 'subject_organization_id', 'proxy_organization_id', 'proxy_by_user_id', 'proxy_consented_at',
  'status', 'visibility', 'urgency', 'is_sensitive', 'is_minor', 'locale', 'entry_channel', 'affected_population', 'consultee_withdrawn_at',
  'created_at', 'updated_at', 'started_at', 'resolved_at', 'supporter_resolved_at', 'escalated_at', 'suggestions_generated_at', 'messages_expire_at',
  // 同じ送信を 2 回受けないための HMAC。元の印と鍵がないと何も分からない
  'submission_key',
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

const INTAKE_KEPT_WHEN_ERASED = ['version', 'indicators', 'indicator_source']

// 相談に付く表。'KEEP' = 残す / 'DELETE' = 行ごと消す / 列の並び = 行は残し、その列の文だけ消す
type Rule = 'DELETE' | 'KEEP' | string[]
const CASE_TABLES: Record<string, Rule> = {
  // やりとりは通信の秘密なので残さない(message_translations は一緒に消える)。支え手が書いた文も消す
  messages: 'DELETE', offers: ['message', 'withdrawal_reason'], coordinator_nudges: ['message'], case_referrals: ['note'],
  // 引き継ぎコードは使えなくする。v1 の内部メモは、支え手が氏名や連絡先を見ながら書いたもの
  case_handover_codes: 'DELETE', case_internal_notes: 'DELETE',
  case_addenda: 'KEEP', case_translations: 'KEEP', case_suggestions: 'KEEP', case_indicators: 'KEEP', ratings: 'KEEP',
  case_summaries: 'KEEP', contributions: 'KEEP', supporter_badges: 'KEEP', coordinator_recruits: 'KEEP', contact_disclosures: 'KEEP',
  // 知らせの処理が通ったかだけで、だれに何件送ったかは持たない
  case_match_notices: 'KEEP',
  // AI が選んだ、必要なサービスの種類(#207)。提案と同じに扱う
  case_company_needs: 'KEEP',
  // 相談者の画面に実際に出した団体と会社の番号(#207)
  case_shown_suggestions: 'KEEP',
}
// p_erase_contents のときに、いつもの分に加えて消すもの。社会貢献の記録とありがとうは、退会した本人の分を withdraw_person が消す
const CASE_TABLES_ERASED: Record<string, Rule> = {
  case_addenda: 'DELETE', case_translations: 'DELETE', case_suggestions: 'DELETE', case_company_needs: 'DELETE', case_shown_suggestions: 'DELETE', case_indicators: ['reason'], ratings: ['comment'],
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

// 退会すると trigger が空にし、空のままにする列(migrations/v2_53)
const USER_CLEARED_BY_TRIGGER = ['contributions_seen_at']

const setColumns = (sql: string) => [...sql.matchAll(/(?:^|,)\s*(\w+) = /g)].map((m) => m[1])

test('相談の列は、残すか消すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('cases')].sort(), [...CASE_KEPT, ...Object.keys(CASE_CONTENTS), ...Object.keys(CASE_ERASED), ...Object.keys(CASE_PARTLY)].sort())
  const update = updateOf(consultations, 'cases')
  for (const [column, value] of Object.entries({ ...CASE_ERASED, ...CASE_PARTLY })) assert.ok(sets(update, column, value), column)
  // 残すと決めた列を書き換えていない
  const assigned = update.slice(0, update.lastIndexOf('WHERE'))
  for (const column of [...CASE_KEPT.filter((c) => !CASE_STAMPED.includes(c)), ...Object.keys(CASE_CONTENTS)]) assert.ok(!sets(assigned, column, ''), column)
  // 中身も消すときは、相談の中身の列だけを消す
  assert.deepEqual([...new Set(setColumns(updateOf(consultationsErase, 'cases')))].sort(), [...Object.keys(CASE_CONTENTS), 'intake_qna'].sort())
  for (const [column, value] of Object.entries(CASE_CONTENTS)) assert.ok(sets(updateOf(consultationsErase, 'cases'), column, value), column)
})

test('相談フォームの項目(intake_qna)は、残すか消すかをすべて決めてある', () => {
  const kept = (sql: string) => sql.match(/WHERE key IN \(([^)]*)\)/)![1].match(/\w+/g)!.sort()
  assert.deepEqual(kept(consultations), [...INTAKE_KEPT].sort())
  assert.deepEqual(kept(consultationsErase), [...INTAKE_KEPT_WHEN_ERASED].sort())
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
  const matches = (sql: string, table: string, how: Rule) => {
    if (how === 'DELETE') assert.match(sql, new RegExp(`DELETE FROM ${table} WHERE case_id = ANY \\(p_case_ids\\)`), table)
    else assert.doesNotMatch(sql, new RegExp(`DELETE FROM ${table}\\b`), table)
    if (Array.isArray(how)) for (const column of how) assert.ok(sets(updateOf(sql, table), column, "(NULL|'')"), `${table}.${column}`)
  }
  for (const [table, how] of Object.entries(CASE_TABLES)) matches(consultations, table, how)
  for (const [table, how] of Object.entries(CASE_TABLES_ERASED)) matches(consultationsErase, table, how)
  // 残すと決めた表には、いつもの退会では触らない。中身も消すときに触るのも、決めた表だけ
  for (const [table, how] of Object.entries(CASE_TABLES)) {
    const touched = new RegExp(`(UPDATE|DELETE FROM) ${table}\\b`)
    if (how === 'KEEP') assert.doesNotMatch(consultations + person, touched, table)
    if (!(table in CASE_TABLES_ERASED)) assert.doesNotMatch(consultationsErase, touched, table)
  }
  assert.deepEqual([...personErase.matchAll(/(DELETE FROM|UPDATE) (\w+)/g)].map((m) => m[2]), ['contributions', 'supporter_badges', 'ratings'])
})

test('残すのは、残してよいと確かめて false を渡したときだけ', () => {
  assert.match(withdrawal, /FUNCTION withdraw_person\(p_user_id uuid, p_successors jsonb DEFAULT '\{\}'::jsonb, p_erase_contents boolean DEFAULT true, p_erase_records boolean DEFAULT true\)/)
  assert.match(person, /erase_contents boolean := coalesce\(p_erase_contents, true\)/)
  assert.match(person, /erase_records boolean := coalesce\(p_erase_records, true\)/)
  // 今の版の利用規約とプライバシーポリシーの両方に同意している人だけ残す(判定は API の関門と同じ consentStatus)。
  // その人が「相談の内容も消す」を選んだら相談の内容だけを消し、社会貢献の記録は残す
  const terms = { document: 'TERMS', version: CURRENT_TERMS_VERSION }
  const privacy = { document: 'PRIVACY', version: CURRENT_PRIVACY_VERSION }
  const agreed = consentStatus([terms, privacy])
  assert.deepEqual(withdrawErasure(agreed, false), { contents: false, records: false })
  assert.deepEqual(withdrawErasure(agreed, true), { contents: true, records: false })
  for (const rows of [[], [terms], [privacy], [terms, { ...privacy, version: '2026-01-01' }]]) {
    for (const chosen of [true, false]) assert.deepEqual(withdrawErasure(consentStatus(rows), chosen), { contents: true, records: true })
  }
  // 退会を通す口は、どれも同じ判定を渡す(LINE に入り直した人も)
  const api = join(__dirname, '../../src/app/api')
  const callers = (readdirSync(api, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => [f, readFileSync(join(api, f), 'utf8')] as const).filter(([, src]) => src.includes('startWithdraw('))
  assert.deepEqual(callers.map(([f]) => f).sort(), ['me/line/complete/route.ts', 'me/withdraw/route.ts'])
  for (const [f, src] of callers) assert.match(src, /startWithdraw\([^\n]*, withdrawErasure\(auth\.consents, (body\.data|state)\.eraseContents\)\)/, f)
})

test('退会したあとに本人が求めたら、退会のときと同じ範囲で中身を消せる', () => {
  assert.equal(consultationsEraseCall.trim(), 'PERFORM erase_case_contents(p_case_ids);')
  const onRequest = functionBody('erase_withdrawn_case')
  assert.match(onRequest, /consultee_withdrawn_at IS NULL THEN\s+RETURN jsonb_build_object\('error', 'NOT_WITHDRAWN'\)/)
  assert.match(onRequest, /PERFORM erase_case_contents\(ARRAY\[p_case_id\]\)/)
  assert.match(withdrawal, /REVOKE ALL ON FUNCTION erase_withdrawn_case\(uuid\) FROM PUBLIC, anon, authenticated;\s+GRANT EXECUTE ON FUNCTION erase_withdrawn_case\(uuid\) TO service_role;/)
  assert.match(withdrawal, /REVOKE ALL ON FUNCTION erase_case_contents\(uuid\[\]\) FROM PUBLIC, anon, authenticated, service_role;/)
})

test('退会したあとの相談に、行を足させない表・申し出を戻させない・退会した人を持ち主にさせない', () => {
  const guarded = withdrawal.match(/FOREACH t IN ARRAY ARRAY\[([^\]]*)\] LOOP\s+EXECUTE format\('DROP TRIGGER IF EXISTS refuse_writes_to_erased_case/)![1].match(/\w+/g)!
  // 評価・記録・連絡先の開示・要約・知らせの印は、相談の中身を書き込まないか、別の所で止めている
  const open = ['ratings', 'contributions', 'supporter_badges', 'case_summaries', 'coordinator_recruits', 'contact_disclosures', 'case_match_notices']
  // あとから足した表は、足した移行が同じ trigger を付ける
  const later = v2.flatMap((sql) => [...sql.matchAll(/CREATE TRIGGER refuse_writes_to_withdrawn_case BEFORE INSERT ON (\w+)\s+FOR EACH ROW EXECUTE/g)].map((m) => m[1]))
  assert.deepEqual(later, ['case_company_needs', 'case_shown_suggestions'])
  assert.deepEqual([...guarded, ...later, ...open].sort(), Object.keys(CASE_TABLES).sort())
  const offerGuard = functionBody('keep_withdrawn_offer_closed')
  assert.match(offerGuard, /NEW\.message := '';\s+NEW\.withdrawal_reason := NULL;\s+NEW\.status := OLD\.status;/)
  assert.match(withdrawal, /CREATE TRIGGER refuse_withdrawn_owner BEFORE UPDATE OF owner_user_id ON cases/)
})

test('利用者の列は、消すか残すかをすべて決めてある', () => {
  assert.deepEqual([...columnsOf('users')].sort(), [...USER_ERASED, ...USER_KEPT, ...USER_CLEARED_BY_TRIGGER].sort())
  for (const column of USER_ERASED) assert.ok(sets(updateOf(person, 'users'), column, 'NULL'), column)
  const forget = v2.find((sql) => sql.includes('CREATE TRIGGER forget_contributions_seen'))!
  assert.match(forget, /BEFORE UPDATE ON users\s+FOR EACH ROW WHEN \(NEW\.withdrawn_at IS NOT NULL\)/)
  for (const column of USER_CLEARED_BY_TRIGGER) assert.match(forget, new RegExp(`NEW\\.${column} := NULL;`))
})

test('退会したあとに書き換えさせない trigger は、相談の中身と、消した利用者の列をすべて守る', () => {
  const guard = functionBody('freeze_withdrawn_case')
  for (const column of ['consultee_withdrawn_at', ...Object.keys(CASE_CONTENTS), ...Object.keys(CASE_ERASED), ...Object.keys(CASE_PARTLY)]) {
    assert.match(guard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
  }
  // 利用者の側の trigger は v2_28 のまま
  const personGuard = functionBody('keep_withdrawn_person_empty')
  for (const column of ['display_name', 'withdrawn_at', ...USER_ERASED]) assert.match(personGuard, new RegExp(`NEW\\.${column} := OLD\\.${column};`), column)
})

test('個人の支え手の登録と、公開ページの名前は、退会で残らない。顔写真の本体も、消すファイルの控えに入る', () => {
  // 登録(本名・顔写真の置き場所など)は行ごと消し、団体の所属は LEFT にする
  assert.match(person, /DELETE FROM supporter_profiles WHERE user_id = p_user_id;/)
  assert.match(updateOf(person, 'organization_memberships'), /status = 'LEFT'/)
  // 行が消えたら写真を控えに入れる・LEFT になったら名前を消す(動きは facePhotoDb.test.ts・publicMemberNameDb.test.ts)
  const last = (trigger: string) => v2.flatMap((sql) => sql.match(new RegExp(`CREATE TRIGGER ${trigger} [\\s\\S]*?;`, 'g')) ?? []).at(-1) ?? ''
  assert.match(last('queue_face_photo_deletion'), /AFTER UPDATE OF photo_path OR DELETE ON supporter_profiles/)
  assert.match(functionBody('queue_face_photo_deletion'), /INSERT INTO pending_file_deletions \(bucket, path\) VALUES \('supporter-face-photos', OLD\.photo_path\)/)
  assert.match(last('clear_public_name'), /BEFORE INSERT OR UPDATE ON organization_memberships\s+FOR EACH ROW WHEN \(NEW\.public_name IS NOT NULL AND NEW\.status NOT IN \('ACTIVE', 'SUSPENDED'\)\)/)
})
