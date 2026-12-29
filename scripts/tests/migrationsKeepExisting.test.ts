// 新しい移行(migrations/)が、前からある物を変えていないかを、流す前と後の DB を比べて確かめる。実行: npm run test:units
//   1. 前からある関数・表・列・連番(sequence)・制約・索引・trigger・ポリシーの、定義と権限
//   2. 前からある表に足した、列・制約・索引・trigger・ポリシー(新しい表に付くものは見ない)
//   3. 前からある表に入っている行(前からある列の中身と、行の数)
// FIRST から最新までのすべての移行に当てはまる。変えるつもりで変えた物だけを INTENDED に書く(書いたのに変わっていなくても落ちる)。
// v2_45 が、v2_41 の person_may_support を作り直して service_role の実行権を外し、支え手を選べなくなるところだった(#275)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { recruitmentDb, id, JOB, LIFE, NAME, ORG, P } from './recruitmentFixture'
import { undoCompanyListings, undoContractEnd, undoContributionsSeen, undoLeadNotices, undoNoticesOnce, undoOutcomes, undoRecords, undoReferralNotice, undoSteps } from './recruitmentUndo'

const FIRST = 'v2_45_recruitments.sql'
// 移行のファイル名: 変えた物の名前。足した物は「足した 」、行の中身や数が変わった表は「行 」で始まる
const INTENDED: Record<string, string[]> = {
  // 退会・利用停止・登録の取りやめ・団体の停止で、手伝いの応募と募集を取り消す
  'v2_45_recruitments.sql': ['足した trigger organizations.cancel_recruitments_of_organization', '足した trigger supporter_profiles.end_applications_of_supporter', '足した trigger users.end_applications_of_person'],
  // 社会貢献の記録に、手伝い(HELPED)を足す。募集に、確定が残っていることを知らせた印を足す
  'v2_46_recruitment_records.sql': [
    'constraint contributions.contributions_kind_check',
    '足した column contributions.recruitment_application_id',
    '足した constraint contributions.contributions_helped', '足した constraint contributions.contributions_recruitment_application_id_fkey',
    '足した index contributions.idx_contributions_help_corrected_once', '足した index contributions.idx_contributions_helped_once',
    '足した column recruitments.settle_reminded_at',
  ],
  // 主担当を引き継いだ支え手に印を付ける。settle_case_leads は v2_41 の定義から、UPDATE の 1 文だけを変えた(下のテスト)
  'v2_47_lead_notices.sql': ['function settle_case_leads(uuid[])', '足した column offers.lead_handed_at', '足した column offers.lead_notified_at', '足した index offers.idx_offers_lead_notice_due'],
  // 運営が団体に伝えたことを、相談者に知らせた時刻
  'v2_48_referral_told_notice.sql': ['足した column case_referrals.told_notified_at'],
  // 解決のあとの経過を、追記と同じ表に種類を分けて入れる。追記の回数(1〜3)の CHECK は、種類ごとの CHECK に替える
  'v2_49_case_outcomes.sql': ['constraint case_addenda.case_addenda_seq_check', '足した column case_addenda.kind', '足した constraint case_addenda.case_addenda_kind_seq', '足した column case_summaries.includes_outcome'],
  // 主担当の知らせの取り出しに鍵をかける(v2_47 の定義に 1 文を足す。下のテスト)。別の経過が送られたことを知らせた印
  'v2_50_notices_once.sql': ['function take_lead_notices(integer)', '足した column case_addenda.other_text_told_at'],
  // 契約を終えた理由・同意した約款・終わりの知らせの印と、お試しの決まり。offer_is_active は、違反で解除した団体を動ける支え手に数えない
  'v2_51_contract_end.sql': [
    'function offer_is_active(offers)',
    ...['end_reason', 'terms_version', 'terms_url', 'terms_agreed_at', 'end_notice_sent_at'].map((c) => `足した column coordinator_contracts.${c}`),
    '足した constraint coordinator_contracts.coordinator_contracts_end_reason', '足した constraint coordinator_contracts.coordinator_contracts_trial_length',
    '足した index coordinator_contracts.idx_coordinator_contracts_one_trial',
  ],
  // 会社の一覧と、相談ごとに選んだ種類の表を足す。相談の中身を消すときに、選んだ種類と画面に出した提案も消す(v2_30 の定義に 2 文を足した。下のテスト)
  'v2_52_company_listings.sql': ['function erase_case_contents(uuid[])'],
  // 社会貢献の記録で、届いたことを最後に見せた記録の時刻。退会した人の値は、trigger が空にする。解決の記録は、いま受け持っている人にも付ける(v2_39 の定義に 1 つの SELECT を足した。下のテスト)
  'v2_53_contributions_seen.sql': ['function record_case_resolution(uuid)', '足した column users.contributions_seen_at', '足した trigger users.forget_contributions_seen'],
}

const db = recruitmentDb('migrationsKeepExisting', 55451, FIRST)
const { skip, ok } = db
before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })

const ROLES = "unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role"
// 名前と、いまの中身。関数・表・列・連番・制約・索引・trigger・ポリシー
const SNAPSHOT = `
  SELECT 'function ' || p.oid::regprocedure AS name, pg_get_functiondef(p.oid) || (SELECT string_agg(role || '=' || has_function_privilege(role, p.oid, 'EXECUTE'), ' ' ORDER BY role) FROM ${ROLES}) AS state
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  UNION ALL SELECT 'table ' || c.relname, concat_ws(' ', c.relkind, c.relrowsecurity, c.relforcerowsecurity, CASE WHEN c.relkind = 'v' THEN pg_get_viewdef(c.oid) END,
      (SELECT string_agg(role || '.' || privilege || '=' || has_table_privilege(role, c.oid, privilege), ' ' ORDER BY role, privilege) FROM ${ROLES}, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS privilege))
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v')
  UNION ALL SELECT 'column ' || c.relname || '.' || a.attname, concat_ws(' ', format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attgenerated, pg_get_expr(d.adbin, d.adrelid),
      (SELECT string_agg(role || '.' || privilege || '=' || has_column_privilege(role, c.oid, a.attnum, privilege), ' ' ORDER BY role, privilege) FROM ${ROLES}, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS privilege))
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v')
  UNION ALL SELECT 'sequence ' || c.relname, concat_ws(' ', format_type(s.seqtypid, NULL), s.seqstart, s.seqincrement, s.seqmax, s.seqmin, s.seqcycle,
      (SELECT string_agg(role || '.' || privilege || '=' || has_sequence_privilege(role, c.oid, privilege), ' ' ORDER BY role, privilege) FROM ${ROLES}, unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) AS privilege))
    FROM pg_class c JOIN pg_sequence s ON s.seqrelid = c.oid WHERE c.relnamespace = 'public'::regnamespace
  UNION ALL SELECT 'constraint ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid) || convalidated::text FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 0 AND contype <> 'n'
  UNION ALL SELECT 'index ' || tablename || '.' || indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'trigger ' || tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid) || tgenabled::text FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'policy ' || tablename || '.' || policyname, concat_ws(' ', permissive, roles::text, cmd, qual, with_check) FROM pg_policies`
type Shot = { state: Record<string, string>; rows: Record<string, string>; columns: Record<string, string[]> }
// columns: 行の中身を比べる表と列(流す前の形)。渡さなければ、いまの形
const shotSql = (columns: Record<string, string[]>) => `SELECT json_build_object('state', (SELECT json_object_agg(name, md5(state)) FROM (${SNAPSHOT}) s), 'rows', json_build_object(${Object.entries(columns)
  .map(([table, list]) => `'${table}', (SELECT count(*) || ' ' || coalesce(md5(string_agg(x, '' ORDER BY x)), '') FROM (SELECT md5(ROW(${list.map((c) => `"${c}"`).join(', ')})::text) AS x FROM "${table}") r)`).join(', ')}))`
const columnsNow = (): Record<string, string[]> => JSON.parse(ok(`SELECT json_object_agg(relname, columns) FROM (SELECT c.relname, json_agg(a.attname ORDER BY a.attnum) AS columns FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' GROUP BY c.relname) t`))
// 1 つの問い合わせで渡せる引数は 100 まで(json_build_object)なので、表を分けて読む
function shoot(columns = columnsNow()): Shot {
  const tables = Object.entries(columns)
  const parts = Array.from({ length: Math.ceil(tables.length / 40) }, (_, n) => JSON.parse(ok(shotSql(Object.fromEntries(tables.slice(n * 40, (n + 1) * 40))))) as Shot)
  return { state: parts[0].state, rows: Object.assign({}, ...parts.map((x) => x.rows)), columns }
}
function changed(then: Shot, now: Shot): string[] {
  const names = Object.keys(then.state).filter((k) => then.state[k] !== now.state[k])
  const added = Object.keys(now.state).filter((k) => !(k in then.state) && /^(column|constraint|index|trigger|policy) /.test(k) && k.split(' ')[1].split('.')[0] in then.columns).map((k) => `足した ${k}`)
  const rows = Object.keys(then.rows).filter((t) => then.rows[t] !== now.rows[t]).map((t) => `行 ${t}`)
  return [...names, ...added, ...rows].sort()
}

// 行の書き換えに気づけるように、おもな表に見本の行を入れておく
const SEEDED = ['users', 'user_consents', 'supporter_profiles', 'organizations', 'organization_memberships', 'coordinator_contracts', 'cases', 'case_addenda', 'case_summaries', 'case_indicators', 'offers', 'messages', 'contributions', 'supporter_badges', 'record_publications', 'notification_prefs', 'audit_logs']
function seed() {
  db.people()
  ok(LIFE)
  ok(`INSERT INTO user_consents (user_id, document, version) VALUES ('${P.花子}', 'TERMS', '1');
    INSERT INTO case_indicators (case_id, indicator_code, status, source) VALUES ('${id(51)}', 'COMPANY:4', 'CONFIRMED', 'ADMIN');
    INSERT INTO case_addenda (case_id, seq, body, created_by_user_id) VALUES ('${id(51)}', 1, '追記', '${P.相談者}'), ('${id(51)}', 3, '3 回目の追記', '${P.相談者}');
    INSERT INTO case_summaries (case_id, content, actions, aftermath, source) VALUES ('${id(51)}', '要約', '', '', 'AI');
    INSERT INTO contributions (user_id, case_id, organization_id, kind, points, indicator_codes, note) VALUES ('${P.花子}', '${id(51)}', NULL, 'THANKS', 0, '{}', NULL), ('${P.管理者}', '${id(51)}', '${ORG}', 'RESOLVED', 5, '{4.4.1}', NULL), ('${P.管理者}', '${id(51)}', '${ORG}', 'CORRECTION', -5, '{}', '訂正');
    INSERT INTO supporter_badges (case_id, supporter_user_id, given_by_user_id, badge_key) VALUES ('${id(51)}', '${P.花子}', '${P.相談者}', 'x');
    INSERT INTO notification_prefs (user_id, email_enabled) VALUES ('${P.花子}', true);
    INSERT INTO audit_logs (actor_user_id, action) VALUES ('${P.運営}', 'x')`)
}
// v2_45 が作った表にも、あとの移行が書き換えたら分かるように行を入れる
function seedRecruitment() {
  db.job(JOB)
  const app = db.applied(JOB, P.花子)
  db.decide(app, 'CONFIRM')
  ok(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${app}', '${P.花子}', 'PERSON', '文')`)
  assert.equal(db.copy(app), NAME.花子)
}

test('新しい移行は、前からある物の定義・権限・行を変えず、前からある表に何も足さない(INTENDED に書いた物を除く)。2 回流しても同じ', { skip }, () => {
  seed()
  const files = readdirSync(join(process.cwd(), 'migrations')).filter((f) => f.startsWith('v2_') && f >= FIRST).sort()
  assert.equal(files[0], FIRST)
  const undo: Record<string, () => string> = { [FIRST]: () => Object.values(undoSteps()).join(' '), 'v2_46_recruitment_records.sql': undoRecords, 'v2_47_lead_notices.sql': undoLeadNotices, 'v2_48_referral_told_notice.sql': undoReferralNotice, 'v2_49_case_outcomes.sql': undoOutcomes, 'v2_50_notices_once.sql': undoNoticesOnce, 'v2_51_contract_end.sql': undoContractEnd, 'v2_52_company_listings.sql': undoCompanyListings, 'v2_53_contributions_seen.sql': undoContributionsSeen }
  for (const file of files) {
    const then = shoot()
    assert.ok(Object.keys(then.state).length > 900, '比べる物が読めていない')
    for (const t of SEEDED) assert.ok(!then.rows[t].startsWith('0 '), `${t} に見本の行がない`)
    db.migrate(file)
    const now = shoot(then.columns)
    assert.deepEqual(changed(then, now), [...(INTENDED[file] ?? [])].sort(), file)
    const after = shoot()
    db.migrate(file)
    assert.deepEqual(changed(after, shoot(after.columns)), [], `${file} の 2 回目`)
    // 冒頭に書いた戻し方で、流す前とまったく同じ形に戻る
    if (undo[file]) {
      ok(undo[file]())
      assert.deepEqual(shoot(), then, `${file} を戻したあと`)
      db.migrate(file)
    }
    if (file === FIRST) seedRecruitment()
  }
})

// 相談者が選ぶ・取り下げ・退会・停止のすべてが通る関数なので、変える所を 1 文に限る
test('v2_47 の settle_case_leads は、v2_41 の定義と、主担当にする UPDATE の 1 文だけが違う', () => {
  const body = (file: string) => readFileSync(join(process.cwd(), 'migrations', file), 'utf8').match(/^CREATE OR REPLACE FUNCTION settle_case_leads[\s\S]*?\n\$\$;/m)![0]
  const handOver = /UPDATE offers SET accepted_order = 1,[^;]*WHERE id = heir\.id;/
  const [before, after] = [body('v2_41_lead_handover.sql'), body('v2_47_lead_notices.sql')]
  assert.match(before, handOver)
  assert.notEqual(after, before)
  assert.equal(after.replace(handOver, ''), before.replace(handOver, ''))
})

test('v2_50 の take_lead_notices は、v2_47 の定義に、鍵を取る 1 文を足しただけ', () => {
  const body = (file: string) => readFileSync(join(process.cwd(), 'migrations', file), 'utf8').match(/^CREATE OR REPLACE FUNCTION take_lead_notices[\s\S]*?\n\$\$;/m)![0]
  assert.equal(body('v2_50_notices_once.sql').replace(/  -- 同時に.*\n  PERFORM pg_advisory_xact_lock\(.*\);\n/, ''), body('v2_47_lead_notices.sql'))
})

test('v2_52 の erase_case_contents は、v2_30 の定義に、選んだ種類と、画面に出した提案を消す 2 文を足しただけ', () => {
  const body = (file: string) => readFileSync(join(process.cwd(), 'migrations', file), 'utf8').match(/^CREATE OR REPLACE FUNCTION erase_case_contents[\s\S]*?\n\$\$;/m)![0]
  assert.equal(body('v2_52_company_listings.sql').replace('  DELETE FROM case_company_needs WHERE case_id = ANY (p_case_ids);\n  DELETE FROM case_shown_suggestions WHERE case_id = ANY (p_case_ids);\n', ''), body('v2_30_case_cancel_reason.sql'))
})

test('v2_53 の record_case_resolution は、v2_39 の定義に、いま受け持っている人を集める SELECT を足しただけ。戻し方に書いた定義は v2_39 と同じ', () => {
  const body = (sql: string) => sql.match(/^CREATE OR REPLACE FUNCTION record_case_resolution[\s\S]*?\n\$\$;/m)![0]
  const read = (file: string) => readFileSync(join(process.cwd(), 'migrations', file), 'utf8')
  const before = body(read('v2_39_indicator_decision.sql'))
  const added = /      UNION\n      -- 団体: いま受け持っている人[^\n]*\n(?: {6}.*\n){4}/
  const after = body(read('v2_53_contributions_seen.sql'))
  assert.match(after, added)
  assert.equal(after.replace(added, ''), before)
  assert.equal(body(undoContributionsSeen()), before)
})

test('権限だけ・定義だけの変化も、前からある表に足した物・行の書き換えも見つける', { skip }, () => {
  const then = shoot()
  const cases: [string, string[]][] = [
    ['REVOKE EXECUTE ON FUNCTION person_may_support(users) FROM service_role', ['function person_may_support(users)']],
    ['GRANT EXECUTE ON FUNCTION person_may_support(users) TO anon', ['function person_may_support(users)']],
    ['ALTER FUNCTION withdraw_offer(uuid, uuid, text) SECURITY DEFINER', ['function withdraw_offer(uuid,uuid,text)']],
    ['REVOKE USAGE ON SEQUENCE cases_display_seq FROM service_role', ['sequence cases_display_seq']],
    ['ALTER SEQUENCE cases_display_seq INCREMENT 2', ['sequence cases_display_seq']],
    ['DROP TRIGGER settle_leads_on_change ON users', ['trigger users.settle_leads_on_change']],
    ['ALTER TABLE offers ALTER COLUMN message DROP NOT NULL', ['column offers.message']],
    ["ALTER TABLE offers ADD CONSTRAINT short_message CHECK (message <> 'x')", ['足した constraint offers.short_message']],
    ['CREATE TRIGGER extra BEFORE INSERT ON offers FOR EACH ROW EXECUTE FUNCTION prevent_contribution_update()', ['足した trigger offers.extra']],
    ['CREATE INDEX extra ON offers (message)', ['足した index offers.extra']],
    ['ALTER TABLE offers ADD COLUMN extra text', ['足した column offers.extra']],
    ['CREATE POLICY extra ON offers USING (true)', ['足した policy offers.extra']],
    [`UPDATE users SET locale = 'en' WHERE id = '${P.次郎}'`, ['行 users']],
    [`DELETE FROM contributions WHERE kind = 'THANKS'`, ['行 contributions']],
    [`INSERT INTO audit_logs (action) VALUES ('x')`, ['行 audit_logs']],
    // 新しい表と、その制約・索引は数えない
    ['CREATE TABLE extra (id uuid PRIMARY KEY, user_id uuid REFERENCES users(id))', []],
  ]
  for (const [change, names] of cases) {
    // 途中の状態を読むので、変えたあとの形は同じトランザクションの中で取る
    const half = Object.entries(then.columns)
    const read = [half.slice(0, 40), half.slice(40)].map((x) => shotSql(Object.fromEntries(x)))
    const shots = read.map((q) => JSON.parse(ok(`BEGIN; ${change}; ${q}; ROLLBACK`)) as Shot)
    const now = { state: shots[0].state, rows: { ...shots[0].rows, ...shots[1].rows }, columns: then.columns }
    assert.deepEqual(changed(then, now), names, change)
  }
})
