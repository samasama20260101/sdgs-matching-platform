// 運営の「団体に伝える相談」: 一覧に出す分と、「伝えた」の記録。実行: npm run test:units
// 本物の API を使い捨ての Postgres につないで確かめる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'

const db = disposablePostgres('adminReferralsDb', 55443)
const { skip, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = id(1), OTHER = id(2)
const CASE = id(21), ENTRY = id(31), ENTRY_B = id(32)
let me = ADMIN
let notices: string[] = []
// 相談者への知らせ
let told: string[] = []
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': { requireAdmin: async () => ({ appUser: { id: me } }), requireActiveAppUser: async () => ({ appUser: { id: me } }) },
  '@/lib/server/caseAccess': { resolveCaseAccess: async (_: unknown, caseId: string) => ({ role: 'CONSULTEE', canDecide: true, caseRow: { id: caseId, status: 'OPEN', display_id: 'CASE-1' } }) },
  '@/lib/server/supportAuth': { caseBlockedResponse: () => null }, '@/lib/server/suggestions': {}, '@/lib/server/caseAddenda': {},
  '@/lib/server/organizationContact': { notifyConsultees: async (caseId: string, kind: string) => { told.push(`${kind} ${caseId}`) } },
  '@/lib/server/opsNotify': { notifyOps: async (n: { kind: string }) => { notices.push(n.kind) } },
})

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE TABLE cases (id uuid PRIMARY KEY, display_id text, status text DEFAULT 'OPEN', consultee_withdrawn_at timestamptz);
    CREATE TABLE directory_entries (id uuid PRIMARY KEY, name text, phone text, website_url text, visibility text DEFAULT 'PUBLIC', verification_status text DEFAULT 'SOURCE_OFFICIAL');
    CREATE TABLE case_referrals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), directory_entry_id uuid, status text DEFAULT 'CONSENTED', consented_at timestamptz DEFAULT now(), handled_by_user_id uuid, handled_at timestamptz, note text, UNIQUE (case_id, directory_entry_id));
    CREATE TABLE audit_logs (actor_user_id uuid, action text, target_table text, target_id uuid, metadata jsonb);
  `)
  for (let n = 0; n < 2; n += 1) db.migrate('v2_48_referral_told_notice.sql')
})
after(() => { if (!skip) db.stop() })
beforeEach(async () => {
  if (skip) return
  await runAfter()
  ok(`TRUNCATE cases, directory_entries, case_referrals, audit_logs;
    INSERT INTO directory_entries (id, name, phone) VALUES ('${ENTRY}', '窓口A', '00-0000-0001'), ('${ENTRY_B}', '窓口B', NULL);
    INSERT INTO cases (id, display_id) VALUES ('${CASE}', 'CASE-1');`)
  me = ADMIN
  notices = []
  told = []
})

const REFERRAL = id(41)
const ask = (referralId = REFERRAL, caseId = CASE, entry = ENTRY, at = '2026-12-25T05:20:00Z') => ok(`INSERT INTO case_referrals (id, case_id, directory_entry_id, consented_at) VALUES ('${referralId}', '${caseId}', '${entry}', '${at}')`)
const list = async () => (await callApi('admin/referrals', 'GET')).body.referrals as { id: string; displayId: string; name: string; phone: string | null; unlisted: boolean; phoneUnchecked: boolean }[]
const record = (told: boolean, referralId = REFERRAL) => callApi('admin/referrals/[referralId]', 'PATCH', { params: { referralId }, json: { told } })
const row = () => ok(`SELECT concat_ws(' ', status, handled_by_user_id, handled_at IS NOT NULL) FROM case_referrals WHERE id = '${REFERRAL}'`)
const logs = () => ok(`SELECT string_agg(action || ' ' || actor_user_id, ',') FROM audit_logs`)

test('一覧には、受付中と支援中の相談のまだ伝えていない分だけを、頼まれた順に団体ごとに出す', { skip }, async () => {
  ask(id(42), CASE, ENTRY_B, '2026-12-27T00:00:00Z')
  ask()
  for (const [n, columns] of ["'MATCHED', NULL", "'CANCELLED', NULL", "'RESOLVED', NULL", "'CLOSED', NULL", "'OPEN', now()"].entries()) {
    ok(`INSERT INTO cases (id, display_id, status, consultee_withdrawn_at) VALUES ('${id(50 + n)}', 'CASE-5${n}', ${columns})`)
    ask(id(60 + n), id(50 + n), ENTRY, `2026-12-26T0${n}:00:00Z`)
  }
  assert.deepEqual((await list()).map((r) => [r.displayId, r.name, r.phone]), [['CASE-1', '窓口A', '00-0000-0001'], ['CASE-50', '窓口A', '00-0000-0001'], ['CASE-1', '窓口B', null]])
  // 台帳から外した団体と、照合していない番号には、印を付けて残す
  ok(`UPDATE directory_entries SET visibility = 'HIDDEN', verification_status = 'UNVERIFIED'`)
  assert.deepEqual((await list()).map((r) => [r.unlisted, r.phoneUnchecked]), [[true, true], [true, true], [true, false]])
})

test('伝えたと記録すると一覧から消え、だれが・いつが残る。押し直しても、ほかの人が押しても、記録は 1 回', { skip }, async () => {
  ask()
  // 同時に 2 回押しても 1 回
  assert.deepEqual((await Promise.all([record(true), record(true)])).map((r) => r.status), [200, 200])
  assert.deepEqual([await list(), row(), logs()], [[], `CONTACTED ${ADMIN} t`, `admin.referral_told ${ADMIN}`])
  me = OTHER
  assert.deepEqual([(await record(true)).body.code, row(), logs()], ['CONFLICT', `CONTACTED ${ADMIN} t`, `admin.referral_told ${ADMIN}`])
  // 取り消すと一覧に戻る。取り消したことも残る
  assert.equal((await record(false)).status, 200)
  assert.equal((await record(false)).status, 200)
  assert.deepEqual([(await list()).length, row(), logs()], [1, 'CONSENTED f', `admin.referral_told ${ADMIN},admin.referral_told_undo ${OTHER}`])
  assert.equal((await record(true, id(99))).status, 404)
})

test('伝えたあとに相談が終わっていても記録は受け、終わった相談の記録は取り消せない。退会で取り下げた分は記録できない', { skip }, async () => {
  ask()
  ok(`UPDATE cases SET status = 'CANCELLED'`)
  assert.equal((await record(true)).status, 200)
  assert.deepEqual([(await record(false)).body.code, row()], ['CASE_ENDED', `CONTACTED ${ADMIN} t`])
  ok(`UPDATE case_referrals SET status = 'WITHDRAWN', handled_by_user_id = NULL, handled_at = NULL`)
  assert.deepEqual([(await record(true)).body.code, row()], ['CONFLICT', 'WITHDRAWN f'])
})

test('相談者が「運営から伝えてもらう」を押し直しても、伝えた記録は消えず、知らせも 1 回', { skip }, async () => {
  const consent = () => callApi('cases/[id]/referrals', 'POST', { params: { id: CASE }, json: { entryId: ENTRY } })
  assert.equal((await consent()).status, 200)
  await runAfter()
  const [{ id: referralId }] = await list()
  assert.equal((await record(true, referralId)).status, 200)
  assert.equal((await consent()).status, 200)
  await runAfter()
  assert.deepEqual([await list(), notices, ok('SELECT status FROM case_referrals')], [[], ['REFERRAL_CONSENT'], 'CONTACTED'])
})

test('伝えたと記録すると、相談者に 1 度だけ知らせる。取り消して付け直しても 2 通目は送らず、団体ごとに知らせる', { skip }, async () => {
  ask()
  await Promise.all([record(true), record(true)])
  await runAfter()
  assert.deepEqual(told, [`REFERRAL_TOLD ${CASE}`])
  for (const again of [false, true]) await record(again)
  await runAfter()
  assert.equal(told.length, 1)
  ask(id(42), CASE, ENTRY_B)
  await record(true, id(42))
  await runAfter()
  assert.equal(told.length, 2)
})

test('終わった相談・相談者が退会した相談・すぐ取り消した記録では知らせない', { skip }, async () => {
  for (const change of ["status = 'CANCELLED'", "status = 'RESOLVED'", "status = 'CLOSED'", 'consultee_withdrawn_at = now()']) {
    ok(`TRUNCATE cases CASCADE; INSERT INTO cases (id, display_id) VALUES ('${CASE}', 'CASE-1'); UPDATE cases SET ${change}`)
    ask()
    assert.equal((await record(true)).status, 200)
    await runAfter()
    assert.deepEqual(told, [], change)
  }
  ok(`TRUNCATE cases CASCADE; INSERT INTO cases (id, display_id, status) VALUES ('${CASE}', 'CASE-1', 'MATCHED')`)
  ask()
  await record(true)
  await record(false)
  await runAfter()
  assert.deepEqual([told, ok('SELECT told_notified_at IS NULL FROM case_referrals')], [[], 't'])
})
