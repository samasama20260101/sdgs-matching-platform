// 支え手が抜けた・団体を止めた・メンバーを外したときに、相談を宙に浮かせない(migrations/v2_36・v2_37・v2_41・v2_47)。実行: npm run test:units
// 移行の SQL を使い捨ての Postgres に流し、本物の API と毎日の処理をつないで確かめる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { isNewLead, leadHandedAt } from '../../src/lib/domain/offers'

const db = disposablePostgres('offersAndMembersDb', 55435)
const { skip, sql, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// OWNER = いちばん前からいる管理の人 / SECOND = あとから管理になった人 / STAFF = 外すメンバー / ASKER = 相談者 / HELPER = 個人の支え手
const OWNER = id(1), SECOND = id(2), STAFF = id(3), ASKER = id(4), HELPER = id(5)
const ORG = id(11), OTHER = id(12)
const CASE = id(21), CASE_B = id(22), CASE_C = id(23), CASE_D = id(24)
const OFFER = id(31), OFFER_B = id(32), OFFER_C = id(33), OFFER_D = id(34)

let me = OWNER
let notices: unknown[] = []
// 主担当を引き継いだ知らせの宛先: [人, 団体]
let leadNotices: unknown[] = []
// 送るときに、知らせた印が付いている引き継ぎの数
let markedWhenSent: string[] = []
// loadSupportCase が読んだときの申し出の状態(読んだあとに DB が変わったことにする)
let seen = 'PENDING'
// 毎日の処理が、分類の抜けた相談を分類し直すか
let classifying = false
const auth = () => ({ appUser: { id: me }, authUser: { email: 'a@example.com', email_confirmed_at: '2026-01-01' }, aal: 'aal2', consents: { supporter: true } })
const { runAfter } = stubModules({
  'server-only': {},
  '@opennextjs/cloudflare': { getCloudflareContext: async () => ({ env: {} }) },
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': { requireActiveAppUser: async () => auth(), requireAdmin: async () => auth() },
  '@/lib/server/supportAuth': { requireFace: async () => ({ userId: me, rf: { face: { kind: 'ORGANIZATION', organizationId: ORG, organizationApproved: true } } }), supporterConsentResponse: () => null },
  '@/lib/server/supportCases': { loadSupportCase: async () => ({ caseRow: { id: CASE, status: 'OPEN' }, item: { canOffer: true }, mine: { id: OFFER, status: seen } }) },
  '@/lib/server/organizationContact': { notifyConsultees: async (caseId: string, kind: string) => { notices.push([caseId, kind]) }, notifyWithContact: async (users: string[], organizationId: string | null, kind: string) => { if (kind === 'LEAD') { leadNotices.push([users, organizationId]); markedWhenSent.push(ok('SELECT count(*) FROM offers WHERE lead_notified_at IS NOT NULL')) } } },
  '@/lib/server/opsNotify': { notifyOps: async (n: { kind: string; cases: { caseId: string }[] }) => { notices.push([n.kind, ...n.cases.map((c) => c.caseId).sort()]) } },
  '@/lib/server/caseAccess': { resolveCaseAccess: async () => ({ role: 'CONSULTEE', canDecide: true, caseRow: { subject_type: 'PERSON', owner_user_id: ASKER } }) }, '@/lib/faces': { canSupportNow: async () => true },
  '@/lib/server/directoryClaim': {}, '@/lib/server/supporterPhotos': { photoUrlOf: () => null },
  '@/lib/server/caseAi': { reclassifyCase: async (caseId: string) => { ok(`UPDATE cases SET is_sensitive = true WHERE id = '${caseId}'`); return true } }, '@/lib/server/suggestions': {}, '@/lib/server/caseKnowledge': { summarizeMissedCases: async () => 0 },
  '@/lib/server/consents': { withCurrentConsent: async (rows: unknown[]) => (classifying ? rows : []), recordSupporterConsent: async () => undefined }, '@/lib/server/rateLimit': { pruneRateLimitHits: async () => undefined },
})
process.env.CRON_SECRET = 'cron'

const TABLES = 'users, supporter_profiles, organizations, organization_memberships, organization_invitations, coordinator_contracts, cases, offers, messages, audit_logs'
const PEOPLE = `
  INSERT INTO users (id) VALUES ${[OWNER, SECOND, STAFF, ASKER, HELPER].map((u) => `('${u}')`).join(', ')};
  INSERT INTO organizations (id) VALUES ('${ORG}'), ('${OTHER}');
  INSERT INTO organization_memberships (id, organization_id, user_id, role, joined_at) VALUES
    ('${id(41)}', '${ORG}', '${OWNER}', 'OWNER', '2026-01-01'), ('${id(42)}', '${ORG}', '${SECOND}', 'OWNER', '2026-02-01'), ('${id(43)}', '${ORG}', '${STAFF}', 'MEMBER', '2025-12-01');`

const migrate = () => { for (const f of ['v2_36_offer_withdrawal.sql', 'v2_37_member_handover.sql', 'v2_41_lead_handover.sql', 'v2_47_lead_notices.sql', 'v2_50_notices_once.sql']) db.migrate(f); ok(contractEndStanding) }
// v2_51 のうち、動ける団体の決まりだけ(ほかは契約の列がそろった DB で contractEndDb.test.ts が見る)
const contractEndStanding = readFileSync(join(process.cwd(), 'migrations/v2_51_contract_end.sql'), 'utf8').match(/^CREATE OR REPLACE FUNCTION offer_is_active[\s\S]*?\n\$\$;/m)![0]
before(() => {
  if (skip) return
  db.start()
  // 移行と処理が使う列だけの表。最後の管理の人を外せない決まりは、v2_28 の関数をそのまま使う
  const lastOwner = readFileSync(join(process.cwd(), 'migrations/v2_28_withdrawal_erase.sql'), 'utf8').match(/CREATE OR REPLACE FUNCTION prevent_last_active_organization_owner_removal\(\)[\s\S]*?\$\$;/)![0]
  ok(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role LOGIN;
    CREATE TABLE users (id uuid PRIMARY KEY, auth_user_id uuid, auth_deleted_at timestamptz, withdrawn_at timestamptz, is_suspended boolean, role text DEFAULT 'PERSON', age_years int, age_base_date date);
    CREATE TABLE supporter_profiles (user_id uuid PRIMARY KEY, status text DEFAULT 'ACTIVE', real_name text DEFAULT '本名', phone_verified_at timestamptz, remote_ok boolean, photo_path text);
    CREATE TABLE case_referrals (case_id uuid, directory_entry_id uuid, status text, consented_at timestamptz, handled_at timestamptz); CREATE TABLE supporter_badges (id uuid, case_id uuid); CREATE TABLE case_addenda (id uuid, case_id uuid, kind text DEFAULT 'ADDENDUM', body text, seq int, created_at timestamptz);
    CREATE TABLE organizations (id uuid PRIMARY KEY, display_id text, name text DEFAULT '団体', org_type text DEFAULT 'NPO', status text DEFAULT 'ACTIVE', vetting_status text DEFAULT 'APPROVED', application jsonb DEFAULT '{"purpose":"SUPPORT"}', region_country text, prefecture text, photo_path text, contact_email text, approved_at timestamptz, approved_by_user_id uuid, reception_status text);
    CREATE TABLE organization_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, user_id uuid, role text DEFAULT 'MEMBER', status text DEFAULT 'ACTIVE', joined_at timestamptz, left_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE TABLE organization_invitations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, email text, role text DEFAULT 'MEMBER', status text DEFAULT 'PENDING', invited_by_user_id uuid, accepted_by_user_id uuid, accepted_at timestamptz, expires_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz);
    CREATE UNIQUE INDEX ON organization_memberships (organization_id, user_id) WHERE status IN ('INVITED', 'ACTIVE', 'SUSPENDED');
    CREATE UNIQUE INDEX ON organization_invitations (organization_id, lower(email)) WHERE status = 'PENDING';
    CREATE TABLE supporter_service_areas (organization_id uuid, region_code text, is_nationwide boolean);
    CREATE TABLE coordinator_contracts (organization_id uuid, status text, starts_on date, ends_on date, end_reason text, closed_at timestamptz);
    CREATE TABLE cases (id uuid PRIMARY KEY, display_id text DEFAULT 'C', status text DEFAULT 'OPEN', subject_type text DEFAULT 'COMPANY', subject_organization_id uuid, proxy_organization_id uuid, owner_user_id uuid, assignee_user_id uuid, consultee_withdrawn_at timestamptz, is_sensitive boolean DEFAULT false, is_minor boolean DEFAULT false, sensitive_reasons text[] DEFAULT '{}', visibility text DEFAULT 'LISTED',
      supporter_resolved_at timestamptz, escalated_at timestamptz, started_at timestamptz, resolved_at timestamptz, created_at timestamptz DEFAULT now() - interval '5 days', updated_at timestamptz DEFAULT now(),
      ai_sdg_suggestion jsonb, suggestions_generated_at timestamptz);
    CREATE TABLE offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), supporter_kind text DEFAULT 'ORGANIZATION', supporter_user_id uuid NOT NULL, supporter_organization_id uuid, created_by_user_id uuid, message text DEFAULT '', status text DEFAULT 'PENDING',
      accepted_order int, accepted_at timestamptz, accepted_by_user_id uuid, invited_by_offer_id uuid, declined_at timestamptz, declined_by_user_id uuid, withdrawn_at timestamptz, withdrawn_by_user_id uuid, withdrawal_reason text, created_at timestamptz DEFAULT now(), updated_at timestamptz);
    CREATE UNIQUE INDEX ON offers (case_id, accepted_order) WHERE status = 'ACCEPTED' AND accepted_order IS NOT NULL;
    CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), sender_user_id uuid NOT NULL, message_type text, content text, created_at timestamptz DEFAULT now());
    CREATE TABLE pending_file_deletions (bucket text, path text, created_at timestamptz, delete_after timestamptz DEFAULT now());
    CREATE TABLE audit_logs (actor_user_id uuid, organization_id uuid, action text, target_table text, target_id uuid, metadata jsonb);
    ${lastOwner}
    CREATE TRIGGER prevent_last_active_organization_owner_removal BEFORE DELETE OR UPDATE ON organization_memberships FOR EACH ROW EXECUTE FUNCTION prevent_last_active_organization_owner_removal();
    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  `)
  migrate()
})
after(() => { if (!skip) db.stop() })
beforeEach(async () => {
  if (skip) return
  await runAfter()
  ok(`TRUNCATE ${TABLES}; ${PEOPLE}`)
  me = OWNER
  seen = 'PENDING'
  classifying = false
  notices = []
  leadNotices = []
  markedWhenSent = []
})

const addCase = (caseId: string, columns: Record<string, string> = {}) => {
  const all = { owner_user_id: ASKER, assignee_user_id: ASKER, ...columns }
  ok(`INSERT INTO cases (id, ${Object.keys(all).join(', ')}) VALUES ('${caseId}', ${Object.values(all).map((v) => (v === 'NULL' ? v : `'${v}'`)).join(', ')})`)
}
const addOffer = (offerId: string, caseId: string, status: string, o: { org?: string; user?: string; order?: number; withdrawnAt?: string } = {}) =>
  ok(`INSERT INTO offers (id, case_id, status, supporter_organization_id, supporter_user_id, created_by_user_id, accepted_order, withdrawn_at) VALUES ('${offerId}', '${caseId}', '${status}', '${o.org ?? ORG}', '${o.user ?? OWNER}', '${o.user ?? OWNER}', ${o.order ?? 'NULL'}, ${o.withdrawnAt ? `'${o.withdrawnAt}'` : 'NULL'})`)
const caseState = (caseId = CASE) => ok(`SELECT status || CASE WHEN escalated_at IS NULL THEN '' ELSE ' 知らせ済み' END FROM cases WHERE id = '${caseId}'`)
const offerState = (offerId = OFFER) => ok(`SELECT status FROM offers WHERE id = '${offerId}'`)
const people = (caseId: string) => ok(`SELECT owner_user_id || ' ' || assignee_user_id FROM cases WHERE id = '${caseId}'`)
// 相談の中心(accepted_order = 1)の申し出。0 人や 2 人になっていれば、それも分かる
const lead = (caseId = CASE) => ok(`SELECT string_agg(id::text, ',') FROM offers WHERE case_id = '${caseId}' AND status = 'ACCEPTED' AND accepted_order = 1`)
const YESTERDAY = new Date(Date.now() - 24 * 3_600_000).toISOString()

const withdraw = (reason?: string) => callApi('support/cases/[id]/offer', 'DELETE', { params: { id: CASE }, json: { face: 'x', reason } })
const daily = async () => { notices = []; return callApi('cron/auto-close-cases', 'GET', { headers: { Authorization: 'Bearer cron' } }) }

test('ただ 1 者の支え手がやめると受付中に戻り、その場で、申し出がない相談としてもう一度だけ知らせる', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED', escalated_at: '2026-12-01' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  seen = 'ACCEPTED'
  assert.equal((await withdraw(' ')).body.code, 'REASON_REQUIRED')
  assert.equal((await withdraw('人手が足りない')).status, 200)
  assert.deepEqual([caseState(), offerState()], ['OPEN', 'WITHDRAWN'])
  assert.equal(ok("SELECT content || message_type FROM messages"), '{"key":"offerWithdrawn","params":{}}SYSTEM')
  assert.equal(ok('SELECT withdrawal_reason FROM offers'), '人手が足りない')
  await runAfter()
  assert.deepEqual(notices, [['UNMATCHED', CASE]])
  // 朝のメールは、前の日のメールのあとに印が付いた相談を「新しく」と数える
  assert.equal(ok(`SELECT escalated_at > '${YESTERDAY}' FROM cases`), 't')
  await daily()
  assert.deepEqual(notices, [])
  // その場で知らせられなくても、毎日の処理が拾う
  ok('UPDATE cases SET escalated_at = NULL')
  await daily()
  assert.deepEqual(notices, [['UNMATCHED', CASE]])
})

test('届いて 24 時間たたない相談は、支え手がやめてもまだ知らせない', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED', created_at: new Date().toISOString() })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  assert.equal((await withdraw('理由')).status, 200)
  await runAfter()
  assert.deepEqual([caseState(), notices], ['OPEN', []])
})

test('ただ 1 者の支え手が、返事のない共同支援の招待を残してやめても、知らせ直す', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED', escalated_at: '2026-12-01' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  addOffer(OFFER_B, CASE, 'INVITED', { org: OTHER })
  assert.equal((await withdraw('理由')).status, 200)
  await runAfter()
  assert.deepEqual([offerState(OFFER_B), notices], ['WITHDRAWN', [['UNMATCHED', CASE]]])

  // 団体が受けたあとの招待は、相談者が選べる申し出なので残す。ほかの支え手がいれば、招待も残す
  addCase(CASE_B, { status: 'MATCHED' })
  addOffer(OFFER_C, CASE_B, 'ACCEPTED', { order: 1 })
  addOffer(OFFER_D, CASE_B, 'PENDING', { org: OTHER })
  ok(`SELECT withdraw_offer('${OFFER_C}', '${OWNER}', '理由')`)
  assert.deepEqual([caseState(CASE_B), offerState(OFFER_D)], ['OPEN', 'PENDING'])
  addCase(CASE_C, { status: 'MATCHED' })
  for (const [n, status] of ['ACCEPTED', 'ACCEPTED', 'INVITED'].entries()) addOffer(id(90 + n), CASE_C, status, { org: id(60 + n), order: status === 'ACCEPTED' ? n + 1 : undefined })
  ok(`SELECT withdraw_offer('${id(90)}', '${OWNER}', '理由')`)
  assert.deepEqual([caseState(CASE_C), offerState(id(92))], ['MATCHED', 'INVITED'])
})

test('相談者が最後の申し出を見送ったら、知らせ直す。ほかの申し出や支え手がいれば知らせない', { skip }, async () => {
  const decline = (offerId: string) => callApi('cases/[id]/offers/[offerId]', 'POST', { params: { id: CASE, offerId }, json: { action: 'decline' } })
  me = ASKER
  addCase(CASE, { escalated_at: '2026-12-01' })
  addOffer(OFFER, CASE, 'PENDING')
  addOffer(OFFER_B, CASE, 'PENDING', { org: OTHER })
  assert.equal((await decline(OFFER)).status, 200)
  await runAfter()
  assert.deepEqual([offerState(), caseState(), notices], ['DECLINED', 'OPEN 知らせ済み', []])
  assert.equal(ok(`SELECT escalated_at < '2026-12-02' FROM cases`), 't')
  assert.equal((await decline(OFFER_B)).status, 200)
  await runAfter()
  assert.deepEqual([offerState(OFFER_B), notices], ['DECLINED', [['UNMATCHED', CASE]]])
  // もう見送った申し出を見送り直しても、選ばれた申し出を見送ろうとしても、何も変わらない
  assert.equal((await decline(OFFER)).status, 200)
  ok(`UPDATE offers SET status = 'ACCEPTED' WHERE id = '${OFFER}'; UPDATE cases SET status = 'MATCHED'`)
  assert.equal((await decline(OFFER)).status, 200)
  await runAfter()
  assert.deepEqual([offerState(), notices.length], ['ACCEPTED', 1])
})

test('選ばれる前の申し出を取り下げたときも、待っている申し出がなくなれば知らせ直す。ほかの支え手がいれば変えない', { skip }, async () => {
  addCase(CASE, { escalated_at: '2026-12-01' })
  addOffer(OFFER, CASE, 'PENDING')
  addOffer(OFFER_B, CASE, 'PENDING', { org: OTHER })
  assert.equal((await withdraw()).status, 200)
  assert.equal(caseState(), 'OPEN 知らせ済み')
  ok(`SELECT withdraw_offer('${OFFER_B}', '${OWNER}', NULL)`)
  assert.equal(caseState(), 'OPEN')
  assert.equal(ok('SELECT count(*) FROM messages'), '0')

  addCase(CASE_B, { status: 'MATCHED', escalated_at: '2026-12-01' })
  addOffer(OFFER_C, CASE_B, 'ACCEPTED', { order: 1 })
  addOffer(OFFER_D, CASE_B, 'ACCEPTED', { org: OTHER, order: 2 })
  ok(`SELECT withdraw_offer('${OFFER_C}', '${OWNER}', '理由')`)
  assert.equal(caseState(CASE_B), 'MATCHED 知らせ済み')
  // 残った支え手が中心になる
  assert.equal(lead(CASE_B), OFFER_D)
})

test('解決の報告への返事待ち・終わった相談では、支援をやめられない', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED', supporter_resolved_at: '2026-12-01' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  assert.equal((await withdraw('理由')).body.code, 'REPORT_PENDING')
  ok("UPDATE cases SET supporter_resolved_at = NULL, status = 'CLOSED'")
  assert.equal((await withdraw('理由')).body.code, 'CASE_NOT_ACTIVE')
  // 報告が残ったまま解決した相談も、「返事を待っています」とは言わない
  ok("UPDATE cases SET supporter_resolved_at = '2026-12-01', status = 'RESOLVED'")
  assert.equal((await withdraw('理由')).body.code, 'CASE_NOT_ACTIVE')
  assert.equal(offerState(), 'ACCEPTED')
  ok('UPDATE cases SET consultee_withdrawn_at = now()')
  assert.equal((await withdraw('理由')).status, 404)
})

test('申し出を読んだあとに選ばれていたら、取り下げも出し直しも、支え手のいない「支援中」を作らない', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  assert.equal((await withdraw()).body.code, 'REASON_REQUIRED')
  seen = 'WITHDRAWN'
  assert.equal((await callApi('support/cases/[id]/offer', 'POST', { params: { id: CASE }, json: { face: 'x', message: '手伝います' } })).body.code, 'ALREADY')
  assert.deepEqual([caseState(), offerState()], ['MATCHED', 'ACCEPTED'])
})

// 片方のトランザクションを開いたまま、もう片方を動かす。返すのは、あとから来たほうの答え
async function overlapping<T>(first: string, second: () => T | Promise<T>, rest = ''): Promise<T> {
  const child = spawn(db.psql, db.args(), { stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin.end(`BEGIN; ${first}; SELECT pg_sleep(0.8); ${rest}; COMMIT;`)
  const done = new Promise((r) => child.on('exit', r))
  // 先の側が失敗して終わっていたら、待ち続けずに進む
  while (child.exitCode === null && ok("SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()") === '0') await new Promise((r) => setTimeout(r, 20))
  const answer = await second()
  assert.equal(await done, 0)
  return answer
}
test('取り下げと「選ぶ」が同時でも、先に済んだほうに合わせる', { skip }, async () => {
  const accept = `SELECT accept_sos_offer('${OFFER}', '${ASKER}', 3)`
  addCase(CASE)
  addOffer(OFFER, CASE, 'PENDING')
  assert.match(await overlapping(accept, () => ok(`SELECT withdraw_offer('${OFFER}', '${OWNER}', NULL)`)), /REASON_REQUIRED/)
  assert.deepEqual([caseState(), offerState()], ['MATCHED', 'ACCEPTED'])
  // 同じ申し出を続けて選んでも、2 者目として数えない
  addOffer(OFFER_B, CASE, 'PENDING', { org: OTHER })
  assert.match(ok(accept), /OFFER_NOT_PENDING/)
  assert.equal(offerState(OFFER_B), 'PENDING')

  ok(`TRUNCATE cases CASCADE`)
  addCase(CASE)
  addOffer(OFFER, CASE, 'PENDING')
  assert.match(await overlapping(`SELECT withdraw_offer('${OFFER}', '${OWNER}', NULL)`, () => ok(accept)), /OFFER_NOT_PENDING/)
  assert.deepEqual([caseState(), offerState()], ['OPEN', 'WITHDRAWN'])
})

test('相談者が選ぶと、今までどおり順番が付き、3 者目で残りを見送る', { skip }, () => {
  addCase(CASE)
  for (const [n, offerId] of [OFFER, OFFER_B, OFFER_C, OFFER_D].entries()) addOffer(offerId, CASE, 'PENDING', { org: id(60 + n) })
  assert.match(ok(`SELECT accept_sos_offer('${OFFER}', '${HELPER}', 3)`), /FORBIDDEN/)
  assert.match(ok(`SELECT accept_sos_offer('${id(99)}', '${ASKER}', 3)`), /OFFER_NOT_FOUND/)
  for (const [n, offerId] of [OFFER, OFFER_B, OFFER_C].entries()) assert.equal(JSON.parse(ok(`SELECT accept_sos_offer('${offerId}', '${ASKER}', 3)`)).accepted_order, n + 1)
  assert.deepEqual([caseState(), offerState(OFFER_D)], ['MATCHED', 'DECLINED'])
  assert.match(ok(`SELECT accept_sos_offer('${OFFER_D}', '${ASKER}', 3)`), /OFFER_NOT_PENDING/)
})

test('退会・団体を閉じるときも、同じ後始末をして、知らせ直す', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED', escalated_at: '2026-12-01', supporter_resolved_at: '2026-12-02' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  addCase(CASE_B, { escalated_at: '2026-12-01' })
  addOffer(OFFER_B, CASE_B, 'INVITED')
  ok(`SELECT stop_supporting('${OWNER}', '${ORG}')`)
  assert.deepEqual([caseState(), caseState(CASE_B), offerState(), offerState(OFFER_B)], ['OPEN', 'OPEN', 'WITHDRAWN', 'WITHDRAWN'])
  assert.equal(ok('SELECT count(*) FROM cases WHERE supporter_resolved_at IS NOT NULL'), '0')
  assert.equal(ok('SELECT count(*) FROM messages'), '1')
  const { finishWithdraw } = (await import(join(process.cwd(), 'src/lib/server/withdraw.ts'))) as typeof import('../../src/lib/server/withdraw')
  await finishWithdraw(OWNER, OWNER, {}, { newOwners: { membershipIds: [], userIds: [] }, orphanedCases: [] })
  await runAfter()
  assert.deepEqual(notices, [['UNMATCHED', CASE, CASE_B]])
})

test('止めた個人の支え手・いま支えられない団体の待っている申し出は、相談者に見えず、選べない。戻すと、また選べる', { skip }, async () => {
  const { buildConsulteeView } = await import('../../src/lib/server/consulteeView')
  const { waitingOfferCounts } = await import('../../src/lib/server/offerStanding')
  type CaseRow = Parameters<typeof buildConsulteeView>[0]
  const shown = async () => (await buildConsulteeView({ id: CASE, status: 'OPEN', subject_organization_id: null, intake_qna: {} } as CaseRow)).offers.map((o) => o.id)
  const choose = (offerId: string) => callApi('cases/[id]/offers/[offerId]', 'POST', { params: { id: CASE, offerId }, json: { action: 'accept' } })
  addCase(CASE)
  addOffer(OFFER, CASE, 'PENDING', { user: HELPER })
  ok(`INSERT INTO supporter_profiles (user_id) VALUES ('${HELPER}'); UPDATE offers SET supporter_kind = 'INDIVIDUAL', supporter_organization_id = NULL, created_at = now() - interval '1 hour'`)
  addOffer(OFFER_B, CASE, 'PENDING', { org: OTHER, user: SECOND })
  const both = [OFFER, OFFER_B]
  for (const [stop, restore, hidden] of [
    ['UPDATE users SET is_suspended = true', 'UPDATE users SET is_suspended = false', OFFER],
    ["UPDATE supporter_profiles SET status = 'SUSPENDED'", "UPDATE supporter_profiles SET status = 'ACTIVE'", OFFER],
    ['UPDATE users SET age_years = 17, age_base_date = CURRENT_DATE', 'UPDATE users SET age_years = NULL, age_base_date = NULL', OFFER],
    ["UPDATE organizations SET vetting_status = 'SUSPENDED'", "UPDATE organizations SET vetting_status = 'APPROVED'", OFFER_B],
  ]) {
    ok(stop)
    assert.deepEqual(await shown(), both.filter((o) => o !== hidden), stop)
    assert.equal((await waitingOfferCounts([{ id: CASE, status: 'OPEN' }])).get(CASE), 1, stop)
    const refused = await choose(hidden)
    assert.deepEqual([refused.status, refused.body.code, offerState(hidden), caseState()], [409, 'SUPPORTER_UNAVAILABLE', 'PENDING', 'OPEN'], stop)
    ok(restore)
    assert.deepEqual(await shown(), both, restore)
  }
  assert.equal((await waitingOfferCounts([{ id: CASE, status: 'OPEN' }])).get(CASE), 2)
  // 選べない申し出だけになったら、申し出のない相談として運営とコーディネーターに回る。戻すと、申し出ありに戻る
  const { askable } = await import('../../src/lib/server/coordinator')
  ok(`UPDATE offers SET status = 'DECLINED' WHERE id = '${OFFER_B}'`)
  await daily()
  assert.deepEqual([notices, await askable(CASE)], [[], 'HAS_OFFER'])
  ok('UPDATE users SET is_suspended = true')
  await daily()
  assert.deepEqual([notices, await askable(CASE), caseState(), offerState()], [[['UNMATCHED', CASE]], 'OK', 'OPEN 知らせ済み', 'PENDING'])
  ok('UPDATE users SET is_suspended = false')
  assert.equal(await askable(CASE), 'HAS_OFFER')
  ok(`UPDATE offers SET status = 'PENDING' WHERE id = '${OFFER_B}'`)
  assert.equal((await choose(OFFER)).status, 200)
  // 選んだあとに止まった人は、支援中の支え手として見えたまま(やりとりが残っている)
  ok('UPDATE users SET is_suspended = true')
  assert.deepEqual(await shown(), both)
})

test('あとから機微・18歳未満の扱いになった相談では、個人の支え手の申し出を相談者に出さず、選ばせず、申し出のない相談として回す', { skip }, async () => {
  const { buildConsulteeView } = await import('../../src/lib/server/consulteeView')
  const { waitingOfferCounts } = await import('../../src/lib/server/offerStanding')
  const { askable } = await import('../../src/lib/server/coordinator')
  type CaseRow = Parameters<typeof buildConsulteeView>[0]
  const shown = async () => (await buildConsulteeView({ id: CASE, status: 'OPEN', subject_organization_id: null, intake_qna: {} } as CaseRow)).offers.map((o) => o.id)
  const counted = async () => (await waitingOfferCounts([{ id: CASE, status: 'OPEN' }])).get(CASE) ?? 0
  const choose = (offerId: string) => callApi('cases/[id]/offers/[offerId]', 'POST', { params: { id: CASE, offerId }, json: { action: 'accept' } })
  ok(`INSERT INTO supporter_profiles (user_id) VALUES ('${HELPER}')`)
  addCase(CASE)
  addOffer(OFFER, CASE, 'PENDING', { user: HELPER })
  ok(`UPDATE offers SET supporter_kind = 'INDIVIDUAL', supporter_organization_id = NULL, created_at = now() - interval '1 hour'`)
  addOffer(OFFER_B, CASE, 'PENDING', { org: OTHER, user: SECOND })
  assert.deepEqual([await shown(), await counted()], [[OFFER, OFFER_B], 2])
  for (const column of ['is_sensitive', 'is_minor']) {
    ok(`UPDATE cases SET is_sensitive = false, is_minor = false; UPDATE cases SET ${column} = true`)
    // 団体の申し出は残る
    assert.deepEqual([await shown(), await counted()], [[OFFER_B], 1], column)
    const refused = await choose(OFFER)
    assert.deepEqual([refused.status, refused.body.code, offerState(), caseState()], [409, 'SUPPORTER_UNAVAILABLE', 'PENDING', 'OPEN'], column)
  }
  // 個人の申し出だけの相談を運営が機微にすると、その場で申し出のない相談として知らせる
  ok(`UPDATE cases SET is_sensitive = false, is_minor = false; UPDATE offers SET status = 'DECLINED' WHERE id = '${OFFER_B}'`)
  assert.equal(await askable(CASE), 'HAS_OFFER')
  assert.equal((await callApi('admin/cases/[id]', 'PATCH', { params: { id: CASE }, json: { sensitive: true } })).status, 200)
  await runAfter()
  assert.deepEqual([notices, await askable(CASE), await shown(), await counted()], [[['UNMATCHED', CASE]], 'OK', [], 0])
})

test('一度知らせたあとの申し出が選べなくなったら、もう一度だけ知らせる。毎日の処理が機微にしたときも、その場で知らせる', { skip }, async () => {
  const mark = () => ok(`SELECT escalated_at > '${YESTERDAY}' FROM cases WHERE id = '${CASE}'`)
  const individual = (offerId: string) => ok(`UPDATE offers SET supporter_kind = 'INDIVIDUAL', supporter_organization_id = NULL, supporter_user_id = '${HELPER}' WHERE id = '${offerId}'`)
  ok(`INSERT INTO supporter_profiles (user_id) VALUES ('${HELPER}')`)
  addCase(CASE, { escalated_at: '2026-12-01' })
  // 一度も申し出のない相談は、知らせ直さない
  await daily()
  assert.deepEqual(notices, [])
  addOffer(OFFER, CASE, 'PENDING')
  individual(OFFER)
  await daily()
  assert.deepEqual([notices, mark()], [[], 'f'])
  assert.equal((await callApi('admin/cases/[id]', 'PATCH', { params: { id: CASE }, json: { sensitive: true } })).status, 200)
  await runAfter()
  assert.deepEqual([notices, mark()], [[['UNMATCHED', CASE]], 't'])
  await daily()
  assert.deepEqual(notices, [])
  // 選べない申し出が残ったまま、あとから来た団体の申し出が取り下げられたとき
  ok(`UPDATE cases SET escalated_at = '2026-12-02'; UPDATE offers SET created_at = '2026-12-01'`)
  await daily()
  assert.deepEqual(notices, [])
  addOffer(OFFER_B, CASE, 'PENDING')
  ok(`SELECT withdraw_offer('${OFFER_B}', '${OWNER}', NULL)`)
  await daily()
  assert.deepEqual([notices, mark()], [[['UNMATCHED', CASE]], 't'])

  // 分類し直し(3 のあとに動く)で機微になった相談
  addCase(CASE_B)
  addOffer(OFFER_C, CASE_B, 'PENDING')
  individual(OFFER_C)
  classifying = true
  await daily()
  assert.deepEqual(notices, [['UNMATCHED', CASE_B]])
})

test('相談者の一覧の申し出の数は、詳細に出る申し出と同じ: 団体がまだ受けていない招待と、終わった相談の申し出は数えない', { skip }, async () => {
  const { buildConsulteeView } = await import('../../src/lib/server/consulteeView')
  const { waitingOfferCounts } = await import('../../src/lib/server/offerStanding')
  type CaseRow = Parameters<typeof buildConsulteeView>[0]
  const counts = async (status: string) => [
    (await waitingOfferCounts([{ id: CASE, status }])).get(CASE) ?? 0,
    (await buildConsulteeView({ id: CASE, status, subject_organization_id: null, intake_qna: {} } as CaseRow)).offers.filter((o) => o.status === 'PENDING').length,
  ]
  addCase(CASE, { status: 'MATCHED' })
  addOffer(OFFER, CASE, 'ACCEPTED', { order: 1 })
  addOffer(OFFER_B, CASE, 'INVITED', { org: OTHER })
  assert.deepEqual(await counts('MATCHED'), [0, 0])
  // 団体が受けると、相談者が選べる申し出になる
  ok(`UPDATE offers SET status = 'PENDING' WHERE id = '${OFFER_B}'`)
  assert.deepEqual(await counts('MATCHED'), [1, 1])
  assert.deepEqual(await counts('CLOSED'), [0, 0])
})

test('団体を止めると、まだ選ばれていない申し出だけを取り下げ、相談を申し出待ちに戻す', { skip }, async () => {
  addCase(CASE)
  addOffer(OFFER, CASE, 'PENDING')
  addCase(CASE_B, { status: 'MATCHED' })
  addOffer(OFFER_B, CASE_B, 'ACCEPTED', { order: 1 })
  addCase(CASE_C)
  addOffer(OFFER_C, CASE_C, 'PENDING', { org: OTHER })
  addCase(CASE_D)
  addOffer(OFFER_D, CASE_D, 'PENDING')
  await daily()
  assert.deepEqual(notices, [])
  const patch = (vettingStatus: string) => callApi('admin/orgs/[id]', 'PATCH', { params: { id: ORG }, json: { vettingStatus } })
  assert.equal((await patch('APPROVED')).status, 200)
  assert.equal(offerState(), 'PENDING')
  assert.equal((await patch('SUSPENDED')).status, 200)
  assert.deepEqual([OFFER, OFFER_B, OFFER_C, OFFER_D].map(offerState), ['WITHDRAWN', 'ACCEPTED', 'PENDING', 'WITHDRAWN'])
  await runAfter()
  assert.deepEqual(notices, [['UNMATCHED', CASE, CASE_D]])
})

test('毎日の処理は、止めた・閉じた・契約が終わった団体の申し出を拾い、支えられる団体の申し出には触らない', { skip }, async () => {
  const orgs = [
    [id(61), "'ACTIVE', 'SUSPENDED'", ''], [id(62), "'ARCHIVED', 'APPROVED'", ''], [id(63), "'ACTIVE', 'NOT_APPLIED'", "'ENDED', '2020-01-01', '2020-12-31'"],
    [id(64), "'ACTIVE', 'NOT_APPLIED'", "'ACTIVE', '2020-01-01', '2099-12-31'"], [id(65), "'ACTIVE', 'APPROVED'", "'ENDED', '2020-01-01', '2020-12-31'"],
  ]
  for (const [n, [org, state, contract]] of orgs.entries()) {
    ok(`INSERT INTO organizations (id, status, vetting_status) VALUES ('${org}', ${state})`)
    if (contract) ok(`INSERT INTO coordinator_contracts (organization_id, status, starts_on, ends_on) VALUES ('${org}', ${contract})`)
    addCase(id(70 + n))
    addOffer(id(80 + n), id(70 + n), 'PENDING', { org })
  }
  assert.equal((await daily()).body.withdrawn, 3)
  assert.deepEqual(orgs.map((_, n) => offerState(id(80 + n))), ['WITHDRAWN', 'WITHDRAWN', 'WITHDRAWN', 'PENDING', 'PENDING'])
  assert.deepEqual(notices, [['UNMATCHED', id(70), id(71), id(72)]])
})

test('共同支援の招待を受けたら、相談者に 1 回だけ知らせる。断ったときは知らせない', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED' })
  addOffer(OFFER, CASE, 'INVITED')
  const answer = (action: string) => callApi('support/invitations/[offerId]', 'POST', { params: { offerId: OFFER }, json: { face: 'x', action } })
  assert.equal((await answer('accept')).status, 200)
  assert.equal((await answer('accept')).status, 404)
  await runAfter()
  assert.deepEqual(notices, [[CASE, 'NEW_OFFER']])
  ok("UPDATE offers SET status = 'INVITED'")
  notices = []
  assert.equal((await answer('decline')).status, 200)
  await runAfter()
  assert.deepEqual(notices, [])
})

const changeMember = (membership: number, json: unknown) => callApi('support/orgs/[id]/members/[membershipId]', 'PATCH', { params: { id: ORG, membershipId: id(membership) }, json })

test('メンバーを外すと、担当と受け持ちがいちばん前からいる管理の人に替わり、知らせも外れた人に届かない', { skip }, async () => {
  me = SECOND
  // 会社・地域の相談(出した人も担当も外す人)・引き継ぎ前の代理の相談・ほかの人が担当の相談・外す人が個人で出した相談
  addCase(CASE, { subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: STAFF })
  addCase(CASE_B, { proxy_organization_id: ORG, owner_user_id: 'NULL', assignee_user_id: STAFF })
  addCase(CASE_C, { subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: SECOND, status: 'MATCHED' })
  addCase(CASE_D, { owner_user_id: STAFF, assignee_user_id: STAFF, status: 'MATCHED' })
  addOffer(OFFER, CASE_D, 'ACCEPTED', { user: STAFF, order: 1 })
  // 終わった相談を支えた記録と、ほかの団体での受け持ちは変えない
  addCase(id(25), { status: 'RESOLVED' })
  addOffer(OFFER_B, id(25), 'ACCEPTED', { user: STAFF, order: 1 })
  addOffer(OFFER_C, CASE_C, 'ACCEPTED', { user: STAFF, org: OTHER, order: 1 })

  assert.equal((await changeMember(43, { remove: true })).status, 200)
  assert.deepEqual([people(CASE), people(CASE_C), people(CASE_D)], [`${OWNER} ${OWNER}`, `${SECOND} ${SECOND}`, `${STAFF} ${STAFF}`])
  assert.equal(ok(`SELECT owner_user_id IS NULL AND assignee_user_id = '${OWNER}' FROM cases WHERE id = '${CASE_B}'`), 't')
  assert.equal(ok(`SELECT string_agg(CASE supporter_user_id WHEN '${OWNER}' THEN '次の人' ELSE 'そのまま' END, ',' ORDER BY id) FROM offers WHERE created_by_user_id = '${STAFF}'`), '次の人,そのまま,そのまま')

  const { consulteeUserIds, chosenSupporterUserIds } = (await import(join(process.cwd(), 'src/lib/server/notifyUser.ts'))) as typeof import('../../src/lib/server/notifyUser')
  assert.deepEqual([new Set(await consulteeUserIds(CASE)), new Set(await consulteeUserIds(CASE_C)), await chosenSupporterUserIds(CASE_D)], [new Set([OWNER]), new Set([SECOND]), [OWNER]])
  // 戻すときのために、だれからだれへ替えたかが残る
  const log = JSON.parse(ok("SELECT metadata FROM audit_logs WHERE action = 'organization.work_handover'"))
  assert.deepEqual([log.from, log.to, log.case_ids.length, log.offer_ids], [STAFF, OWNER, 3, [OFFER]])
})

test('最後の管理の人は外せず、担当も招待も変わらない', { skip }, async () => {
  ok(`UPDATE organization_memberships SET role = 'MEMBER' WHERE id = '${id(42)}'`)
  addCase(CASE, { subject_organization_id: ORG, owner_user_id: OWNER, assignee_user_id: OWNER })
  ok(`INSERT INTO organization_invitations (organization_id, email, invited_by_user_id, expires_at) VALUES ('${ORG}', 'a@example.com', '${OWNER}', now() + interval '1 day')`)
  assert.equal((await changeMember(41, { remove: true })).body.code, 'LAST_OWNER')
  assert.equal(people(CASE), `${OWNER} ${OWNER}`)
  assert.equal(ok('SELECT status FROM organization_invitations'), 'PENDING')
})

test('次の管理の人が同時に離れる途中でも、離れた人に担当を渡さない', { skip }, async () => {
  addCase(CASE, { subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: STAFF })
  me = SECOND
  const removed = await overlapping(`UPDATE organization_memberships SET status = 'LEFT' WHERE id = '${id(41)}'`, () => changeMember(43, { remove: true }))
  assert.equal(removed.status, 200)
  assert.equal(people(CASE), `${SECOND} ${SECOND}`)
})

test('外す処理が、ほかの処理と互いに鍵を待って断られたら、1 回だけやり直す', { skip }, async () => {
  addCase(CASE, { subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: STAFF })
  // 退会と同じく、団体の鍵のあとに所属の行を取る。気づくのは外す側だけにする
  const removed = await overlapping(`SET LOCAL deadlock_timeout = '20s'; SELECT pg_advisory_xact_lock(hashtextextended('${ORG}', 0))`, () => changeMember(43, { remove: true }),
    `UPDATE organization_memberships SET left_at = NULL WHERE id = '${id(43)}'`)
  assert.equal(removed.status, 200, JSON.stringify(removed.body))
  assert.equal(people(CASE), `${OWNER} ${OWNER}`)

  const { retryDeadlock } = (await import(join(process.cwd(), 'src/lib/server/retryDeadlock.ts'))) as typeof import('../../src/lib/server/retryDeadlock')
  for (const [codes, runs, last] of [[['40P01', '40P01', ''], 2, '40P01'], [['40P01', ''], 2, ''], [['P0001'], 1, 'P0001'], [[''], 1, '']] as const) {
    let n = 0
    const result = await retryDeadlock(async () => ({ error: { code: codes[n++] } }))
    assert.deepEqual([n, result.error.code], [runs, last])
  }
})

test('申し出た人が空の古い申し出を引き継いでも、社会貢献の記録は受け持っていた人に付く', { skip }, async () => {
  addCase(CASE, { status: 'MATCHED' })
  addOffer(OFFER, CASE, 'ACCEPTED', { user: STAFF, order: 1 })
  ok('UPDATE offers SET created_by_user_id = NULL')
  assert.equal((await changeMember(43, { remove: true })).status, 200)
  assert.equal(ok('SELECT supporter_user_id || $$ $$ || created_by_user_id FROM offers'), `${OWNER} ${STAFF}`)
})

test('招待を受けるとメンバーになる。取り消しと重なったら、取り消した招待では入れない', { skip }, async () => {
  me = HELPER
  const answer = (action: string) => callApi('me/invitations/[invitationId]', 'POST', { params: { invitationId: id(51) }, json: { action } })
  const joined = () => ok(`SELECT string_agg(role || ' ' || status, ',') FROM organization_memberships WHERE user_id = '${HELPER}'`)
  const invite = (role = 'MEMBER') => ok(`TRUNCATE organization_invitations; INSERT INTO organization_invitations (id, organization_id, email, role, invited_by_user_id, expires_at) VALUES ('${id(51)}', '${ORG}', 'a@example.com', '${role}', '${OWNER}', now() + interval '1 day')`)
  invite()
  const late = await overlapping(`UPDATE organization_invitations SET status = 'CANCELLED'`, () => answer('accept'))
  assert.deepEqual([late.status, joined(), invites()], [404, '', 'a@example.com CANCELLED'])

  invite()
  assert.equal((await answer('accept')).status, 200)
  assert.deepEqual([joined(), invites(), ok('SELECT accepted_by_user_id FROM organization_invitations')], ['MEMBER ACTIVE', 'a@example.com ACCEPTED', HELPER])
  assert.equal((await answer('accept')).status, 404)
  // もうメンバーの人が受けても、役割は変わらない
  invite('OWNER')
  assert.equal((await answer('accept')).status, 200)
  assert.equal(joined(), 'MEMBER ACTIVE')
  invite()
  assert.equal((await answer('decline')).status, 200)
  assert.equal(invites(), 'a@example.com CANCELLED')
})

const invites = () => ok("SELECT string_agg(email || ' ' || status, ', ' ORDER BY email, status) FROM organization_invitations")
test('管理の人を外す・一般に下げると、その人が出した招待だけが取り消される', { skip }, async () => {
  for (const change of [{ remove: true }, { role: 'MEMBER' }]) {
    ok(`TRUNCATE ${TABLES}; ${PEOPLE}
      INSERT INTO organization_invitations (organization_id, email, invited_by_user_id, status) VALUES
        ('${ORG}', 'a@example.com', '${SECOND}', 'PENDING'), ('${ORG}', 'b@example.com', '${OWNER}', 'PENDING'), ('${ORG}', 'c@example.com', '${SECOND}', 'ACCEPTED'), ('${OTHER}', 'd@example.com', '${SECOND}', 'PENDING')`)
    assert.equal((await changeMember(42, change)).status, 200)
    assert.equal(invites(), 'a@example.com CANCELLED, b@example.com PENDING, c@example.com ACCEPTED, d@example.com PENDING')
  }
})

test('招待は管理の人だけが取り消せて、期限の切れた招待があっても招き直せる', { skip }, async () => {
  const invite = (email: string) => callApi('support/orgs/[id]/invitations', 'POST', { params: { id: ORG }, json: { email, role: 'MEMBER' } })
  const shown = async () => (((await callApi('support/orgs/[id]', 'GET', { params: { id: ORG } })).body.invitations ?? []) as { id: string; email: string }[])
  const cancel = (invitationId: string, organizationId = ORG) => callApi('support/orgs/[id]/invitations/[invitationId]', 'DELETE', { params: { id: organizationId, invitationId } })
  ok(`INSERT INTO organization_invitations (organization_id, email, invited_by_user_id, expires_at) VALUES ('${ORG}', 'a@example.com', '${OWNER}', now() - interval '1 day')`)
  assert.deepEqual(await shown(), [])
  assert.equal((await invite('a@example.com')).status, 200)
  assert.equal((await invite('a@example.com')).body.code, 'ALREADY')
  assert.equal(invites(), 'a@example.com EXPIRED, a@example.com PENDING')

  const [pending] = await shown()
  assert.equal(pending.email, 'a@example.com')
  me = STAFF
  assert.equal((await cancel(pending.id)).status, 403)
  assert.deepEqual(await shown(), [])
  me = OWNER
  assert.equal((await cancel(pending.id, OTHER)).status, 403)
  assert.equal((await cancel(pending.id)).status, 200)
  assert.equal((await cancel(pending.id)).status, 404)
  assert.equal((await invite('a@example.com')).status, 200)
  assert.equal(invites(), 'a@example.com CANCELLED, a@example.com EXPIRED, a@example.com PENDING')
})

test('移行は、すでにずれている行を直す。何度流しても同じ結果', { skip }, async () => {
  ok('ALTER TABLE organization_memberships DISABLE TRIGGER USER')
  ok(`UPDATE organization_memberships SET status = 'LEFT' WHERE id = '${id(43)}'; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
  ok('ALTER TABLE organization_memberships ENABLE TRIGGER USER')
  // 支え手のいない支援中 / 知らせたあとに支え手がやめた相談 / 止めた団体の申し出だけの相談 / 知らせたあとに動きのない相談
  addCase(CASE, { status: 'MATCHED', supporter_resolved_at: '2026-12-02' })
  addOffer(OFFER, CASE, 'WITHDRAWN', { withdrawnAt: '2026-12-03' })
  addCase(CASE_B, { escalated_at: '2026-12-01' })
  addOffer(OFFER_B, CASE_B, 'WITHDRAWN', { withdrawnAt: '2026-12-03' })
  addCase(CASE_C, { escalated_at: '2026-12-01' })
  addOffer(OFFER_C, CASE_C, 'PENDING', { org: OTHER })
  addCase(CASE_D, { escalated_at: '2026-12-01', subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: STAFF })
  // 支え手がやめて、返事のない招待だけが残っている相談 / 最後の申し出を見送った相談
  addCase(id(26), { escalated_at: '2026-12-01' })
  addOffer(id(36), id(26), 'INVITED')
  addCase(id(27), { escalated_at: '2026-12-01' })
  addOffer(id(37), id(27), 'DECLINED')
  ok(`UPDATE offers SET declined_at = '2026-12-03' WHERE id = '${id(37)}'`)
  // 外れた人の受け持ちと、支え手のいる支援中
  addCase(id(25), { status: 'MATCHED' })
  addOffer(OFFER_D, id(25), 'ACCEPTED', { user: STAFF, order: 1 })
  // 期限切れ・期限なし・外れた人が出した・生きている招待
  ok(`INSERT INTO organization_invitations (organization_id, email, invited_by_user_id, expires_at) VALUES ('${ORG}', 'a@example.com', '${OWNER}', '2026-01-01'), ('${ORG}', 'b@example.com', '${OWNER}', NULL),
    ('${ORG}', 'c@example.com', '${STAFF}', '2099-01-01'), ('${ORG}', 'd@example.com', '${OWNER}', '2099-01-01')`)
  const dump = () => ok(`SELECT json_build_object('c', (SELECT json_agg(c ORDER BY id) FROM cases c), 'o', (SELECT json_agg(o ORDER BY id) FROM offers o), 'i', (SELECT json_agg(i ORDER BY email) FROM organization_invitations i), 'm', (SELECT count(*) FROM messages), 'a', (SELECT count(*) FROM audit_logs))`)
  migrate()
  assert.deepEqual([CASE, CASE_B, CASE_C, CASE_D, id(25), id(26), id(27)].map(caseState), ['OPEN', 'OPEN', 'OPEN', 'OPEN 知らせ済み', 'MATCHED', 'OPEN', 'OPEN'])
  assert.equal(offerState(id(36)), 'WITHDRAWN')
  assert.deepEqual([offerState(OFFER_C), people(CASE_D), ok(`SELECT supporter_user_id FROM offers WHERE id = '${OFFER_D}'`)], ['WITHDRAWN', `${OWNER} ${OWNER}`, OWNER])
  assert.equal(invites(), 'a@example.com EXPIRED, b@example.com EXPIRED, c@example.com CANCELLED, d@example.com PENDING')
  const once = dump()
  migrate()
  assert.equal(dump(), once)
  // 知らせ直したあとに流しても、もう一度は知らせない
  await daily()
  const told = dump()
  migrate()
  assert.equal(dump(), told)
})

test('アプリの役割(service_role)で、取り下げ・外すが通る。後始末の関数は、ほかの役割からは呼べない', { skip }, () => {
  addCase(CASE, { subject_organization_id: ORG, owner_user_id: STAFF, assignee_user_id: STAFF })
  addOffer(OFFER, CASE, 'PENDING')
  ok(`SELECT withdraw_offer('${OFFER}', '${OWNER}', NULL); SELECT withdraw_waiting_offers(ARRAY['${ORG}']::uuid[]); UPDATE organization_memberships SET status = 'LEFT' WHERE id = '${id(43)}'`, 'service_role')
  assert.equal(people(CASE), `${OWNER} ${OWNER}`)
  for (const call of [`withdraw_offer('${OFFER}', '${OWNER}', NULL)`, 'withdraw_waiting_offers(NULL)', 'settle_unsupported_cases(NULL)', `decline_offer('${OFFER}', '${ASKER}')`, `accept_organization_invitation('${id(51)}', '${ASKER}')`, `hand_over_member_work('${ORG}', '${OWNER}')`, `accept_sos_offer('${OFFER}', '${ASKER}', 3)`]) {
    assert.match(sql(`SET ROLE anon; SELECT ${call}`), /permission denied/, call)
  }
})

// --- 中心の支え手の引き継ぎ(v2_41)
const THIRD = id(13)
const byOrg = { [OFFER]: ORG, [OFFER_B]: OTHER, [OFFER_C]: THIRD }
const accept = (offerId: string) => `SELECT accept_sos_offer('${offerId}', '${ASKER}', 3)`
const leave = (offerId: string) => `SELECT withdraw_offer('${offerId}', '${OWNER}', '理由')`
// 動けるメンバーのいる 3 団体が、OFFER・OFFER_B・OFFER_C の順に申し出ている相談。chosen の数だけ、この順に選ばれている
function threeOffers(chosen: number) {
  ok(`INSERT INTO organizations (id) VALUES ('${THIRD}'); INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ('${OTHER}', '${SECOND}', 'OWNER'), ('${THIRD}', '${STAFF}', 'OWNER')`)
  addCase(CASE)
  for (const [n, [offerId, org]] of Object.entries(byOrg).entries()) {
    addOffer(offerId, CASE, 'PENDING', { org })
    if (n < chosen) ok(accept(offerId))
  }
}

test('中心が抜けると、残った支え手のうち、いちばん早く選ばれた人が中心になる。だれも残らなければ、次に選ばれた人がなる', { skip }, () => {
  threeOffers(3)
  assert.equal(lead(), OFFER)
  ok(leave(OFFER))
  assert.equal(lead(), OFFER_B)
  // 中心でない人が抜けても、中心は変わらない
  ok(leave(OFFER_C))
  assert.equal(lead(), OFFER_B)
  ok(leave(OFFER_B))
  assert.deepEqual([caseState(), lead()], ['OPEN', ''])
  // 前に中心だった人が申し出直して選ばれても、2 人にならない
  ok(`UPDATE offers SET status = 'PENDING', accepted_order = NULL`)
  assert.equal(JSON.parse(ok(accept(OFFER_C))).accepted_order, 1)
  assert.equal(JSON.parse(ok(accept(OFFER))).accepted_order > 1, true)
  assert.equal(lead(), OFFER_C)
  assert.equal(ok("SELECT count(*) FROM audit_logs WHERE action = 'case.lead_handover'"), '1')
})

test('退会・団体を閉じるときも引き継ぐ。解決の報告は残り、取り消された・終わった・退会した相談の中心は変えない', { skip }, () => {
  threeOffers(2)
  ok("UPDATE cases SET supporter_resolved_at = now()")
  ok(`SELECT stop_supporting('${OWNER}', '${ORG}')`)
  assert.deepEqual([caseState(), lead(), ok('SELECT supporter_resolved_at IS NOT NULL FROM cases')], ['MATCHED', OFFER_B, 't'])
  for (const columns of ["status = 'RESOLVED'", "status = 'CANCELLED'", "consultee_withdrawn_at = now()"]) {
    ok(`UPDATE cases SET status = 'MATCHED', consultee_withdrawn_at = NULL; UPDATE organizations SET vetting_status = 'APPROVED'; UPDATE offers SET status = 'ACCEPTED' WHERE id = '${OFFER_C}'; UPDATE cases SET ${columns}`)
    ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
    assert.equal(lead(), OFFER_B, columns)
  }
})

test('選ばれたまま動けなくなった支え手からも引き継ぎ、停止を解いても戻さない', { skip }, async () => {
  const stops: [string, string][] = [
    [`UPDATE organizations SET vetting_status = 'REJECTED' WHERE id = '${ORG}'`, "UPDATE organizations SET vetting_status = 'APPROVED'"],
    [`UPDATE organizations SET status = 'ARCHIVED' WHERE id = '${ORG}'`, "UPDATE organizations SET status = 'ACTIVE'"],
    // ただ 1 人のメンバーの利用が止まった・18歳未満になった
    [`UPDATE users SET is_suspended = true WHERE id = '${OWNER}'`, 'UPDATE users SET is_suspended = false'],
    [`UPDATE users SET age_years = 17, age_base_date = CURRENT_DATE WHERE id = '${OWNER}'`, "UPDATE users SET age_base_date = CURRENT_DATE - interval '1 year'"],
    [`UPDATE organization_memberships SET status = 'SUSPENDED' WHERE organization_id = '${ORG}'`, "UPDATE organization_memberships SET status = 'ACTIVE'"],
  ]
  for (const [stop, resume] of stops) {
    ok(`TRUNCATE ${TABLES}; ${PEOPLE}; DROP TRIGGER prevent_last_active_organization_owner_removal ON organization_memberships; DELETE FROM organization_memberships WHERE user_id IN ('${SECOND}', '${STAFF}')`)
    ok('CREATE TRIGGER prevent_last_active_organization_owner_removal BEFORE DELETE ON organization_memberships FOR EACH ROW EXECUTE FUNCTION prevent_last_active_organization_owner_removal()')
    threeOffers(2)
    ok(stop)
    assert.deepEqual([lead(), offerState()], [OFFER_B, 'ACCEPTED'], stop)
    ok(resume)
    assert.equal(lead(), OFFER_B, resume)
  }
})

test('ほかにだれも動けないあいだは中心を変えず、次に選ばれた人か、また動けるようになった人に移す', { skip }, async () => {
  threeOffers(1)
  assert.equal((await callApi('admin/orgs/[id]', 'PATCH', { params: { id: ORG }, json: { vettingStatus: 'SUSPENDED' } })).status, 200)
  assert.deepEqual([caseState(), lead()], ['MATCHED', OFFER])
  assert.equal(JSON.parse(ok(accept(OFFER_B))).accepted_order, 1)
  assert.equal(lead(), OFFER_B)
  // 2 者とも止まり、中心が抜けると、残った止まっている人を中心にしておく
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
  assert.equal(lead(), OFFER_B)
  ok(accept(OFFER_C))
  assert.equal(lead(), OFFER_C)
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${THIRD}'`)
  ok(leave(OFFER_C))
  assert.equal(lead(), OFFER)
  ok(`UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${OTHER}'`)
  assert.equal(lead(), OFFER_B)
})

test('個人の支え手からも引き継ぐ: 登録を止めた・消した・相談が機微になった', { skip }, () => {
  for (const stop of ["UPDATE supporter_profiles SET status = 'SUSPENDED'", 'DELETE FROM supporter_profiles', 'UPDATE cases SET is_sensitive = true', 'UPDATE cases SET is_minor = true', `UPDATE users SET is_suspended = true WHERE id = '${HELPER}'`]) {
    ok(`TRUNCATE ${TABLES}; ${PEOPLE}; INSERT INTO supporter_profiles VALUES ('${HELPER}')`)
    threeOffers(0)
    ok(`UPDATE offers SET supporter_kind = 'INDIVIDUAL', supporter_organization_id = NULL, supporter_user_id = '${HELPER}' WHERE id = '${OFFER}'`)
    ok(accept(OFFER))
    ok(accept(OFFER_B))
    assert.equal(lead(), OFFER)
    ok(stop)
    assert.equal(lead(), OFFER_B, stop)
  }
})

test('2 人が同時に抜けても、抜けるのと選ばれるのが重なっても、中心はちょうど 1 人', { skip }, async () => {
  const suspend = (org: string) => `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${org}'`
  const races: [number, string, string, string][] = [
    [3, leave(OFFER), leave(OFFER_B), OFFER_C],
    [3, leave(OFFER_B), leave(OFFER), OFFER_C],
    [3, suspend(ORG), leave(OFFER_B), OFFER_C],
    [3, leave(OFFER_B), suspend(ORG), OFFER_C],
    [3, suspend(ORG), suspend(OTHER), OFFER_C],
    [1, leave(OFFER), accept(OFFER_B), OFFER_B],
    [1, accept(OFFER_B), leave(OFFER), OFFER_B],
    [1, suspend(ORG), accept(OFFER_B), OFFER_B],
    [1, accept(OFFER_B), suspend(ORG), OFFER_B],
  ]
  for (const [chosen, first, second, expected] of races) {
    ok(`TRUNCATE ${TABLES}; ${PEOPLE}`)
    threeOffers(chosen)
    await overlapping(first, () => ok(second))
    assert.deepEqual([caseState(), lead()], ['MATCHED', expected], `${first} / ${second}`)
  }
})

test('停止を解いた人は、次に中心が抜けたとき、選ばれた順に戻る', { skip }, () => {
  threeOffers(3)
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`)
  ok(`UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${ORG}'`)
  assert.equal(lead(), OFFER_B)
  ok(leave(OFFER_B))
  assert.equal(lead(), OFFER)
})

test('契約だけで支える団体は、契約の期間を変えると中心を渡し、契約が確認されると受け取る。動ける人が入ったときも受け取る', { skip }, () => {
  threeOffers(2)
  ok(`UPDATE organizations SET vetting_status = 'NOT_APPLIED'; INSERT INTO coordinator_contracts (organization_id, status, starts_on, ends_on) VALUES ('${ORG}', 'ACTIVE', '2020-01-01', '2099-12-31'), ('${OTHER}', 'REQUESTED', NULL, NULL)`)
  assert.equal(lead(), OFFER)
  ok(`UPDATE coordinator_contracts SET starts_on = '2099-01-01' WHERE organization_id = '${ORG}'`)
  assert.equal(lead(), OFFER)
  ok(`UPDATE coordinator_contracts SET status = 'ACTIVE', starts_on = '2020-01-01', ends_on = '2020-12-31' WHERE organization_id = '${OTHER}'`)
  assert.equal(lead(), OFFER_B)
  // 動ける人のいない団体に、招待を受けた人が入る
  ok(`UPDATE users SET is_suspended = true WHERE id = '${SECOND}'`)
  assert.equal(lead(), OFFER_B)
  ok(`INSERT INTO organizations (id) VALUES ('${id(14)}')`)
  addOffer(OFFER_D, CASE, 'PENDING', { org: id(14) })
  ok(accept(OFFER_D))
  assert.equal(lead(), OFFER_B)
  ok(`INSERT INTO organization_memberships (organization_id, user_id) VALUES ('${id(14)}', '${HELPER}')`)
  assert.equal(lead(), OFFER_D)
})

test('同じ団体の最後の 2 人が同時に動けなくなっても、中心を渡す', { skip }, async () => {
  threeOffers(2)
  // ORG に残るのは、管理の人 OWNER とメンバー STAFF だけ
  ok(`UPDATE organization_memberships SET status = 'LEFT' WHERE organization_id = '${ORG}' AND user_id = '${SECOND}'`)
  assert.equal(lead(), OFFER)
  await overlapping(`UPDATE organization_memberships SET status = 'LEFT' WHERE organization_id = '${ORG}' AND user_id = '${STAFF}'`, () => ok(`UPDATE users SET is_suspended = true WHERE id = '${OWNER}'`))
  assert.equal(lead(), OFFER_B)
})

test('移行は、中心のいない・中心が動けない支援中の相談だけを直し、流し直しても変えない', { skip }, () => {
  threeOffers(3)
  ok(`UPDATE offers SET status = 'WITHDRAWN' WHERE id = '${OFFER}'`)
  assert.equal(lead(), '')
  migrate()
  assert.equal(lead(), OFFER_B)
  // 中心が動けないまま残っていたもの
  ok(`ALTER TABLE organizations DISABLE TRIGGER settle_leads_on_change; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
  assert.equal(lead(), OFFER_B)
  migrate()
  assert.equal(lead(), OFFER_C)
  const before = ok('SELECT json_agg(o ORDER BY id) FROM offers o')
  migrate()
  assert.equal(ok('SELECT json_agg(o ORDER BY id) FROM offers o'), before)
})

test('動ける団体の決まりは、画面と API の決まり(supportStanding)と同じ', { skip }, async () => {
  const { supportStanding } = (await import(join(process.cwd(), 'src/lib/domain/coordinator.ts'))) as typeof import('../../src/lib/domain/coordinator')
  const { VETTING_STATUSES } = (await import(join(process.cwd(), 'src/lib/domain/orgVetting.ts'))) as typeof import('../../src/lib/domain/orgVetting')
  const { todayInTokyo } = (await import(join(process.cwd(), 'src/lib/domain/age.ts'))) as typeof import('../../src/lib/domain/age')
  threeOffers(1)
  const contracts = [['REQUESTED', null, null], ['DECLINED', null, null], ['ACTIVE', '2020-01-01', '2099-12-31'], ['ACTIVE', '2020-01-01', '2020-12-31'], ['ACTIVE', '2099-01-01', '2099-12-31'], ['ENDED', '2020-01-01', '2020-12-31'], ['ENDED', '2099-01-01', '2099-12-31'], ['ENDED', '2020-01-01', '2020-12-31', 'CONVENIENCE'], ['ENDED', '2021-01-01', '2021-12-31', 'VIOLATION'], ['ENDED', '2021-12-31', '2021-12-31', 'VIOLATION'],
    // 始まる前に終えた契約(終えた日が、開始日より前)と、始まった日に終えた契約
    ['ENDED', '2022-05-01', '2022-05-01', 'CONVENIENCE', '2022-04-01'], ['ENDED', '2022-06-01', '2022-06-01', 'CONVENIENCE', '2022-06-01']] as const
  // 1 件ずつと、2 件の組み合わせ
  const sets = [[], ...contracts.map((c) => [c]), ...contracts.flatMap((a, i) => contracts.slice(i + 1).map((b) => [a, b]))]
  for (const vetting of VETTING_STATUSES) {
    for (const set of sets) {
      ok(`TRUNCATE coordinator_contracts; UPDATE organizations SET vetting_status = '${vetting}' WHERE id = '${ORG}'`)
      if (set.length > 0) ok(`INSERT INTO coordinator_contracts (organization_id, status, starts_on, ends_on, end_reason, closed_at) VALUES ${set.map((c) => `('${ORG}', ${[...c, null, null].slice(0, 5).map((v) => (v === null ? 'NULL' : `'${v}'`)).join(', ')})`).join(', ')}`)
      const s = supportStanding(vetting, set.map(([status, startsOn, endsOn, endReason = null, closedOn = null]) => ({ status, startsOn, endsOn, endReason, closedOn })), todayInTokyo())
      assert.equal(ok(`SELECT offer_is_active(o) FROM offers o WHERE id = '${OFFER}'`), s.canSupport || s.keepsOngoing ? 't' : 'f', `${vetting} ${set.join(' + ')}`)
    }
  }
})

// ---------------------------------------------------------------------------
// 主担当(中心の支え手)を引き継いだ人への知らせ(migrations/v2_47・src/lib/server/leadNotices.ts)
// ---------------------------------------------------------------------------
const marks = () => ok("SELECT string_agg(right(id::text, 2) || CASE WHEN lead_notified_at IS NULL THEN ' まだ' ELSE ' 済み' END, ',' ORDER BY id) FROM offers WHERE lead_handed_at IS NOT NULL")
const send = async () => ((await import('../../src/lib/server/leadNotices')) as typeof import('../../src/lib/server/leadNotices')).sendLeadNotices()
const shownSince = () => (JSON.parse(ok(`SELECT json_agg(o ORDER BY id) FROM offers o`)) as Parameters<typeof leadHandedAt>[0][]).map((o) => leadHandedAt(o) !== null)

test('主担当が抜けると、引き継いだ人にだけ、団体の連絡先と一緒に 1 度だけ知らせる。相談者に選ばれて主担当になった人には知らせない', { skip }, async () => {
  threeOffers(3)
  assert.deepEqual([marks(), await send(), shownSince()], ['', 0, [false, false, false]])
  seen = 'ACCEPTED'
  assert.equal((await withdraw('理由')).status, 200)
  assert.equal(marks(), '32 まだ')
  await runAfter()
  assert.deepEqual([marks(), leadNotices, shownSince()], ['32 済み', [[[OWNER], OTHER]], [false, true, false]])
  assert.equal(await send(), 0)
  // もう一度移ると、次の人にだけ知らせる
  ok(leave(OFFER_B))
  assert.deepEqual([await send(), leadNotices.at(-1), shownSince()], [1, [[OWNER], THIRD], [false, false, true]])
  // だれも残らなければ知らせない。前に引き継いだ人が選び直されても、「選ばれた」の知らせだけで、前の引き継ぎの日も出さない
  ok(leave(OFFER_C))
  ok(`UPDATE offers SET status = 'PENDING', accepted_order = NULL, lead_notified_at = NULL WHERE id = '${OFFER_C}'`)
  ok(accept(OFFER_C))
  assert.deepEqual([lead(), await send(), shownSince()], [OFFER_C, 0, [false, false, false]])
})

test('主担当の団体が止まった・動ける主担当がいない相談で選ばれた: 引き継いだ人には知らせ、選ばれた人には知らせない', { skip }, async () => {
  threeOffers(2)
  assert.equal((await callApi('admin/orgs/[id]', 'PATCH', { params: { id: ORG }, json: { vettingStatus: 'SUSPENDED' } })).status, 200)
  await runAfter()
  assert.deepEqual([lead(), leadNotices], [OFFER_B, [[[OWNER], OTHER]]])
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
  ok(accept(OFFER_C))
  assert.deepEqual([lead(), await send()], [OFFER_C, 0])
})

test('引き継いだ人がいま相談を開けないあいだは知らせず、開けるようになったら知らせる。終わった・退会した相談では知らせない', { skip }, async () => {
  threeOffers(2)
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER}'`)
  ok(leave(OFFER))
  assert.deepEqual([lead(), await send(), marks()], [OFFER_B, 0, '32 まだ'])
  for (const columns of ["status = 'RESOLVED'", 'consultee_withdrawn_at = now()']) {
    ok(`UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${OTHER}'; UPDATE cases SET ${columns}`)
    assert.equal(await send(), 0, columns)
    ok("UPDATE cases SET status = 'MATCHED', consultee_withdrawn_at = NULL")
  }
  assert.deepEqual([await send(), leadNotices], [1, [[[OWNER], OTHER]]])
})

test('同時に 2 回送っても 1 通。同じ団体が一度に 2 件を引き継いでも、メールは 1 通', { skip }, async () => {
  ok(`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ('${OTHER}', '${SECOND}', 'OWNER')`)
  for (const [caseId, a, b] of [[CASE, OFFER, OFFER_B], [CASE_B, OFFER_C, OFFER_D]]) {
    addCase(caseId)
    addOffer(a, caseId, 'PENDING')
    addOffer(b, caseId, 'PENDING', { org: OTHER })
    ok(accept(a))
    ok(accept(b))
  }
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`)
  const counts = await Promise.all([send(), send()])
  assert.deepEqual([counts.sort(), leadNotices], [[0, 2], [[[OWNER], OTHER]]])
})

test('担当者が利用停止か退会で受け取れない団体では、いまいる管理者の全員に送る。担当者が受け取れるなら、担当者だけ', { skip }, async () => {
  for (const gone of ['is_suspended = true', 'withdrawn_at = now()']) {
    ok(`TRUNCATE ${TABLES}; ${PEOPLE}`)
    leadNotices = []
    threeOffers(2)
    ok(`INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${OTHER}', '${HELPER}', 'OWNER', 'ACTIVE'), ('${OTHER}', '${STAFF}', 'MEMBER', 'ACTIVE'), ('${OTHER}', '${ASKER}', 'OWNER', 'LEFT')`)
    ok(`UPDATE users SET ${gone} WHERE id = '${OWNER}'`)
    ok(leave(OFFER))
    assert.equal(await send(), 1)
    const [[users, organization]] = leadNotices as [string[], string][]
    assert.deepEqual([leadNotices.length, [...users].sort(), organization], [1, [SECOND, HELPER], OTHER], gone)
  }
})

test('引き継ぎが多いときは、20 件ずつ取り出して送り終えてから次を取り出し、残さない。同じ団体には 1 通', { skip }, async () => {
  ok(`INSERT INTO organizations (id) VALUES ('${THIRD}'); INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ('${OTHER}', '${SECOND}', 'OWNER'), ('${THIRD}', '${STAFF}', 'OWNER')`)
  for (let n = 0; n < 45; n += 1) {
    addCase(id(100 + n))
    addOffer(id(200 + n), id(100 + n), 'PENDING', { org: n < 25 ? OTHER : THIRD })
    ok(`UPDATE cases SET status = 'MATCHED' WHERE id = '${id(100 + n)}'; UPDATE offers SET status = 'ACCEPTED', accepted_order = 1, accepted_at = now() - interval '1 day', lead_handed_at = now() - interval '1 hour' + interval '1 second' * ${n} WHERE id = '${id(200 + n)}'`)
  }
  assert.equal(await send(), 45)
  assert.deepEqual([leadNotices, markedWhenSent], [[[[OWNER], OTHER], [[OWNER], THIRD]], ['20', '40']])
  assert.equal(await send(), 0)
})

test('主担当が抜けるのを待つあいだに選ばれた人が引き継いでも、知らせる', { skip }, async () => {
  threeOffers(1)
  // 抜ける側のトランザクションが先に始まり、相談の鍵を、選ぶ側が先に取る
  const child = spawn(db.psql, db.args(), { stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin.end(`BEGIN; SELECT now(); SELECT pg_sleep(0.6); ${leave(OFFER)}; COMMIT;`)
  const done = new Promise((r) => child.on('exit', r))
  while (child.exitCode === null && ok("SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()") === '0') await new Promise((r) => setTimeout(r, 20))
  ok(accept(OFFER_B))
  assert.equal(await done, 0)
  assert.deepEqual([lead(), await send(), shownSince()], [OFFER_B, 1, [false, true, false]])
})

test('ホームの「主担当になりました」は 7 日で消える', () => {
  const now = Date.parse('2026-12-29T00:00:00Z')
  assert.deepEqual([isNewLead('2026-12-22T00:00:01Z', now), isNewLead('2026-12-22T00:00:00Z', now), isNewLead(null, now)], [true, false, false])
})

test('毎時の処理が、送れていない引き継ぎを拾う。鍵のない呼び出しは断る', { skip }, async () => {
  threeOffers(2)
  ok(leave(OFFER))
  assert.equal((await callApi('cron/lead-notices', 'GET')).status, 401)
  assert.deepEqual((await callApi('cron/lead-notices', 'GET', { headers: { Authorization: 'Bearer cron' } })).body, { handovers: 1 })
  assert.equal(leadNotices.length, 1)
})
