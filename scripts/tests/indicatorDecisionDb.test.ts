// 運営の指標の仕分け(migrations/v2_39): ない番号を断る・確定を取り消せる・社会貢献の記録が指標と食い違わない。実行: npm run test:units
// 移行の SQL を使い捨ての Postgres に流し、本物の API をつないで確かめる。記録を付ける record_case_resolution は v2_29 のものをそのまま使う
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { summarizeContributions, type ContributionRow } from '../../src/lib/domain/score'

const db = disposablePostgres('indicatorDecisionDb', 55437)
const { skip, ok, sql } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(1), HELPER = id(2), GONE = id(3), CASE = id(11)

stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': { requireAdmin: async () => ({ appUser: { id: ADMIN } }) },
  '@/lib/server/caseViewLog': { logAdminCaseExcerpts: async () => true },
})

before(() => {
  if (skip) return
  db.start()
  const record = readFileSync(join(process.cwd(), 'migrations/v2_29_withdrawal_keep_contents.sql'), 'utf8').match(/CREATE OR REPLACE FUNCTION record_case_resolution\(p_case_id uuid\)[\s\S]*?\$\$;/)![0]
  const guard = readFileSync(join(process.cwd(), 'migrations/v2_02_cases.sql'), 'utf8').match(/CREATE OR REPLACE FUNCTION prevent_contribution_update\(\)[\s\S]*?\$\$;/)![0]
  ok(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role LOGIN;
    CREATE TABLE users (id uuid PRIMARY KEY, withdrawn_at timestamptz);
    CREATE TABLE cases (id uuid PRIMARY KEY, display_id text DEFAULT 'CASE-00011', title text DEFAULT '題', description_free text DEFAULT '本文', subject_type text, status text, affected_population int DEFAULT 1, consultee_withdrawn_at timestamptz);
    CREATE TABLE offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid, supporter_kind text, supporter_user_id uuid, supporter_organization_id uuid, created_by_user_id uuid, status text);
    CREATE TABLE messages (case_id uuid, sender_user_id uuid, sender_organization_id uuid, message_type text);
    CREATE TABLE case_indicators (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES cases(id), indicator_code text NOT NULL, source text NOT NULL, status text NOT NULL DEFAULT 'PROPOSED', confidence real, reason text,
      decided_by_user_id uuid REFERENCES users(id), decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (case_id, indicator_code, source));
    CREATE TABLE contributions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, organization_id uuid, case_id uuid, kind text, indicator_codes text[], population bigint CHECK (population > 0), points bigint, note text, created_at timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX ON contributions (user_id, case_id) WHERE kind = 'RESOLVED';
    CREATE TABLE audit_logs (actor_user_id uuid, action text, target_table text, target_id uuid, metadata jsonb);
    ${guard}
    CREATE TRIGGER prevent_contribution_update BEFORE UPDATE ON contributions FOR EACH ROW EXECUTE FUNCTION prevent_contribution_update();
    ${record}
  `)
  // 2 回流しても同じ
  for (let i = 0; i < 2; i += 1) db.migrate('v2_39_indicator_decision.sql')
})
after(() => { if (!skip) db.stop() })

// 解決済みの相談。AI の候補 1.2.1 と 4.1.1 があり、支え手 2 人(1 人は退会した)に、指標が決まる前の記録が付いている
beforeEach(() => {
  if (skip) return
  ok(`TRUNCATE users, cases, offers, messages, case_indicators, contributions, audit_logs;
    INSERT INTO users VALUES ('${ADMIN}'), ('${HELPER}'), ('${GONE}');
    INSERT INTO cases (id, subject_type, status, affected_population) VALUES ('${CASE}', 'PERSON', 'RESOLVED', 3);
    INSERT INTO offers (case_id, supporter_kind, supporter_user_id, status) VALUES ('${CASE}', 'INDIVIDUAL', '${HELPER}', 'ACCEPTED'), ('${CASE}', 'INDIVIDUAL', '${GONE}', 'ACCEPTED');
    INSERT INTO case_indicators (case_id, indicator_code, source) VALUES ('${CASE}', '1.2.1', 'AI'), ('${CASE}', '4.1.1', 'AI');
    SELECT record_case_resolution('${CASE}');
    UPDATE users SET withdrawn_at = now() WHERE id = '${GONE}';`)
})

const decide = (code: string, decision: string, caseId = CASE) => callApi('admin/indicators', 'POST', { json: { caseId, code, decision } })
const states = () => ok(`SELECT string_agg(indicator_code || ' ' || source || ' ' || status, ', ' ORDER BY indicator_code, source) FROM case_indicators`)
const points = (user = HELPER) => ok(`SELECT sum(points) || ' (' || count(*) || ' 行)' FROM contributions WHERE user_id = '${user}'`)
// 画面(わたしの記録)に出る、指標ごとの数
const shown = () => {
  const rows = JSON.parse(ok(`SELECT json_agg(c ORDER BY created_at DESC) FROM contributions c WHERE user_id = '${HELPER}'`)) as ContributionRow[]
  const { resolvedCases, byIndicator } = summarizeContributions(rows, new Date(Date.now() + 60_000))
  return [resolvedCases, byIndicator]
}

test('ない番号・その相談の種類にない番号は足せない。何も変わらない', { skip }, async () => {
  const before = [states(), points()]
  for (const code of ['4.1.11', '99.zz.99', '17.99.1']) {
    const r = await decide(code, 'ADD')
    assert.deepEqual([r.status, r.body.code], [400, 'UNKNOWN_INDICATOR'], code)
  }
  assert.equal((await decide('1.2.1', 'ADD', id(99))).status, 404)
  assert.equal((await decide('1.2.1', 'CONFIRM', id(99))).status, 404)
  assert.deepEqual([states(), points()], before)
  assert.equal(ok('SELECT count(*) FROM audit_logs'), '0')
  // ある番号は足せる
  assert.equal((await decide('4.1.1', 'ADD')).status, 200)
  assert.equal(states(), '1.2.1 AI PROPOSED, 4.1.1 ADMIN CONFIRMED, 4.1.1 AI PROPOSED')
})

test('確定を取り消すと確かめ待ちに戻り、社会貢献の記録からも消える。もう一度決められる', { skip }, async () => {
  await decide('1.2.1', 'CONFIRM')
  await decide('4.1.1', 'CONFIRM')
  assert.deepEqual([points(), shown()], ['6 (3 行)', [1, { '1.2.1': 1, '4.1.1': 1 }]])
  assert.equal((await decide('1.2.1', 'UNDO')).status, 200)
  assert.equal(states(), '1.2.1 AI PROPOSED, 4.1.1 AI CONFIRMED')
  assert.equal(ok(`SELECT count(*) FROM case_indicators WHERE status = 'PROPOSED' AND (decided_by_user_id IS NOT NULL OR decided_at IS NOT NULL)`), '0')
  assert.deepEqual([points(), shown()], ['3 (4 行)', [1, { '4.1.1': 1 }]])
  // 1 つも残らなくても、解決に関わった数は残る
  await decide('4.1.1', 'UNDO')
  assert.deepEqual([points(), shown()], ['0 (5 行)', [1, {}]])
  // 決め直せる
  await decide('4.1.1', 'REJECT')
  await decide('1.2.1', 'CONFIRM')
  assert.equal(states(), '1.2.1 AI CONFIRMED, 4.1.1 AI REJECTED')
  assert.deepEqual([points(), shown()], ['3 (6 行)', [1, { '1.2.1': 1 }]])
  // 退会した人の記録は、切り離したときのまま
  assert.equal(points(GONE), '0 (1 行)')
  assert.equal(ok(`SELECT string_agg(metadata ->> 'decision', ' ') FROM audit_logs`), 'CONFIRM CONFIRM UNDO UNDO REJECT CONFIRM')
})

test('AI と運営の両方が挙げた指標は、まとめて取り消す。一覧には 1 つだけ出し、戻したものは確かめ待ちに出る', { skip }, async () => {
  await decide('1.2.1', 'ADD')
  await decide('1.2.1', 'CONFIRM')
  type Listed = { cases: { confirmed: { code: string }[]; proposed: { code: string; source: string }[] }[] }
  const list = async () => (await callApi('admin/indicators', 'GET')).body as unknown as Listed
  assert.deepEqual((await list()).cases[0].confirmed.map((i) => i.code), ['1.2.1'])
  await decide('1.2.1', 'UNDO')
  const [c] = (await list()).cases
  assert.deepEqual([c.confirmed, c.proposed.map((i) => `${i.code} ${i.source}`).sort()], [[], ['1.2.1 ADMIN', '1.2.1 AI', '4.1.1 AI']])
  assert.equal(points(), '0 (3 行)')
})

test('続けて押しても、訂正の行と操作の記録は二重に入らない', { skip }, async () => {
  await decide('1.2.1', 'CONFIRM')
  const results = await Promise.all(Array.from({ length: 6 }, () => decide('1.2.1', 'UNDO')))
  assert.ok(results.every((r) => r.status === 200))
  assert.equal(points(), '0 (3 行)')
  assert.equal(ok(`SELECT count(*) FROM audit_logs WHERE metadata ->> 'decision' = 'UNDO'`), '1')
})

test('記録の付け直しに失敗したら、指標も元のままで、失敗と返す', { skip }, async () => {
  await decide('1.2.1', 'CONFIRM')
  ok(`ALTER TABLE contributions ADD CONSTRAINT broken CHECK (points >= 0) NOT VALID`)
  assert.equal((await decide('1.2.1', 'UNDO')).status, 500)
  assert.equal(states(), '1.2.1 AI CONFIRMED, 4.1.1 AI PROPOSED')
  ok(`ALTER TABLE contributions DROP CONSTRAINT broken`)
  assert.equal((await decide('1.2.1', 'UNDO')).status, 200)
  assert.equal(points(), '0 (3 行)')
})

test('解決していない相談は、記録に触らない。サーバーのほかからは呼べない', { skip }, async () => {
  ok(`UPDATE cases SET status = 'OPEN'; TRUNCATE contributions`)
  await decide('1.2.1', 'CONFIRM')
  await decide('1.2.1', 'UNDO')
  assert.equal(ok('SELECT count(*) FROM contributions'), '0')
  for (const role of ['anon', 'authenticated']) assert.match(sql(`SET ROLE ${role}; SELECT decide_case_indicator('${CASE}', '1.2.1', 'UNDO', '${ADMIN}')`), /permission denied for function/)
})
