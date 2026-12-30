// 合う相談を支え手に知らせるメール(migrations/v2_42、src/lib/domain/matchMail.ts、/api/cron/match-mail)。実行: npm run test:units
//   1. どの相談を数えるか・ホームの案内・文面
//   2. 本物の処理を、使い捨ての Postgres と偽物のメールの送り口・Auth につないで動かす: だれに届くか・2 通届かないか・本番のほかで実在の人に届かないか
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { buildMatchEmail } from '../../src/lib/server/buttonEmail'
import { countMatches, matchMailGuide, type MatchCase, type MatchFace } from '../../src/lib/domain/matchMail'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

const db = disposablePostgres('matchMail', 55442)
const { skip, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG = id(11), ORG_B = id(12), ASKER = id(1), STAFF = id(2), HELPER = id(3)

// ---------------------------------------------------------------------------
// 1. 決まりと文面
// ---------------------------------------------------------------------------
const matchCase = (over: Partial<MatchCase> = {}): MatchCase => ({
  id: id(21), status: 'OPEN', visibility: 'LISTED', subject_type: 'PERSON', subject_organization_id: null, owner_user_id: ASKER, assignee_user_id: ASKER,
  is_sensitive: false, is_minor: false, consultee_withdrawn_at: null, region_code: 'JP-13', indicators: ['1.2.1'], offers: [], ...over,
})
const orgFace = (over: Partial<MatchFace> = {}, organizationId = ORG): MatchFace => ({
  face: { kind: 'ORGANIZATION', userId: STAFF, organizationId, organizationApproved: true, membershipActive: true, mfaVerified: false }, areas: ['PERSON:1', 'COMPANY:1'], regionCodes: ['JP-13'], nationwide: false, ...over,
})
const individual: MatchFace = { face: { kind: 'INDIVIDUAL', userId: HELPER, profileActive: true }, areas: ['PERSON:1', 'COMPANY:1'], regionCodes: ['JP-13'], nationwide: false }

test('数えるのは、分野と地域の両方が合い、その人が中身を見られ、まだ申し出ていない相談だけ', () => {
  const n = (over: Partial<MatchCase>, faces: MatchFace[] = [orgFace()], authenticator = false) => countMatches([matchCase(over)], faces, { authenticator, requireMfaForSensitive: true })
  assert.equal(n({}), 1)
  assert.equal(n({}, [orgFace({ areas: ['PERSON:3'] })]), 0)
  assert.equal(n({}, [orgFace({ regionCodes: ['JP-43'] })]), 0)
  assert.equal(n({}, [orgFace({ regionCodes: [], nationwide: true })]), 1)
  assert.equal(n({ region_code: null }), 0)
  assert.equal(n({ region_code: null }, [orgFace({ regionCodes: [], nationwide: true })]), 1)
  assert.equal(n({ indicators: [] }), 0)
  // 機微・18歳未満は、認証アプリの登録を済ませた団体のメンバーだけ
  for (const hidden of [{ is_sensitive: true }, { is_minor: true }]) assert.deepEqual([n(hidden), n(hidden, [orgFace()], true)], [0, 1])
  // 個人の支え手は、会社・地域の、機微でない相談だけ。登録を済ませていても変わらない
  assert.deepEqual([n({}, [individual]), n({ subject_type: 'COMPANY' }, [individual]), n({ subject_type: 'COMPANY', is_sensitive: true }, [individual], true)], [0, 1, 0])
  // 自分の相談・自分の団体の相談・相談者が退会した相談・一覧に出ない相談
  for (const own of [{ owner_user_id: STAFF }, { assignee_user_id: STAFF }, { subject_type: 'COMPANY' as const, subject_organization_id: ORG }, { consultee_withdrawn_at: '2026-12-01' }, { visibility: 'UNLISTED' }]) assert.equal(n(own), 0, JSON.stringify(own))
  const offer = (over: object) => ({ offers: [{ kind: 'ORGANIZATION', user_id: STAFF, organization_id: ORG, ...over }] })
  assert.deepEqual([n(offer({})), n(offer({ organization_id: ORG_B })), n(offer({ kind: 'INDIVIDUAL', organization_id: null }))], [0, 1, 1])
  // いくつの団体に入っていても、同じ相談は 1 回だけ
  assert.equal(n({}, [orgFace(), orgFace({}, ORG_B)]), 1)
})

test('ホームの案内は 1 つだけ。受け取れている人と、この知らせを送らない立場には出さない', () => {
  const org = { kind: 'ORGANIZATION', vetted: true, approved: true, role: 'OWNER' } as const
  const on = { matchable: true, email: true, regionsListed: true }
  const off = { matchable: false, email: false, regionsListed: true }
  assert.deepEqual([matchMailGuide(org, on), matchMailGuide(org, { ...on, email: false }), matchMailGuide(org, off), matchMailGuide({ ...org, role: 'MEMBER' }, { ...off, email: true })], [null, 'EMAIL', 'AREAS', 'ASK_ADMIN'])
  assert.equal(matchMailGuide({ ...org, vetted: false }, off), null)
  const person = { kind: 'INDIVIDUAL', approved: true } as const
  assert.deepEqual([matchMailGuide(person, { ...on, email: false }), matchMailGuide(person, off), matchMailGuide({ ...person, approved: false }, { ...on, email: false })], ['EMAIL', 'AREAS', null])
  // 地域の一覧がない国の個人は、選びに行っても合う相談が決まらないので出さない
  assert.deepEqual([false, true].map((email) => matchMailGuide(person, { ...off, email, regionsListed: false })), [null, null])
})

test('メールには件数・一覧へのボタン・止め方だけを書き、件名はほかの知らせと同じ', () => {
  const mail = buildMatchEmail('ja', 3, 'https://app.example')
  assert.equal(mail.subject, '明日もsamasama からのお知らせ')
  assert.equal(mail.text, 'あなたに合う新しい相談が3件あります。\n\n相談の一覧を見る\nhttps://app.example/support/find\n\n----\nこのメールの配信を停止するには、アプリの「マイページ」→「通知設定」で「あなたに合う相談」をオフにしてください。\n')
  assert.ok(buildMatchEmail('en', 1, 'https://app.example').text.startsWith('There is 1 new request that matches you.'))
  assert.ok(buildMatchEmail('es', 2, 'https://app.example').text.includes('https://app.example/es/support/find'))
})

// ---------------------------------------------------------------------------
// 2. 送る処理
// ---------------------------------------------------------------------------
const emailOf = (authId: string) => `u${Number(authId.slice(-12))}@example.com`
let sent: { to: string; text: string }[] = []
let authenticators: string[] = []
let failing = false
let binding = true
// この表とアドレスは読めない
let unreadable = ''
const EMAIL = { send: async (m: { to: string; subject: string; text: string }) => {
  if (failing) throw Object.assign(new Error('x'), { code: 'E_RATE_LIMIT_EXCEEDED' })
  sent.push(m)
  return { messageId: 'x' }
} }
const onPostgres = supabaseOn(db)
let me = STAFF
let country = 'JP'
stubModules({
  'server-only': {},
  '@opennextjs/cloudflare': { getCloudflareContext: async () => ({ env: binding ? { EMAIL } : {} }) },
  '@/lib/supabase/server': { supabaseAdmin: { ...onPostgres,
    from: (table: string) => { if (table === unreadable) throw new Error('unreadable'); return onPostgres.from(table) },
    auth: { admin: {
    getUserById: async (authId: string) => authId === unreadable ? { data: { user: null }, error: new Error('unreadable') } : ({ data: { user: { email: emailOf(authId), ...(authenticators.includes(authId) ? { factors: [{ factor_type: 'totp', status: 'verified' }] } : {}) } }, error: null }),
  } } } },
  // 立場の確かめは supportAuth.ts の仕事。STAFF は社会課題を選んだ団体、ほかは何も選んでいない立場にする
  '@/lib/server/supportAuth': { requireFace: async () => ({ userId: me, rf: { areas: me === STAFF ? ['PERSON:1'] : [], regionCodes: ['JP-13'], country, nationwide: false } }) },
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ appUser: { id: me } }) },
})
process.env.CRON_SECRET = 'cron'
process.env.NOTIFY_FROM_EMAIL = '明日もsamasama <no-reply@samasama.site>'

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role LOGIN BYPASSRLS;
    CREATE TABLE users (id uuid PRIMARY KEY, auth_user_id uuid, locale text DEFAULT 'ja', role text DEFAULT 'PERSON', withdrawn_at timestamptz, is_suspended boolean DEFAULT false, age_years int DEFAULT 40, age_base_date date DEFAULT '2026-01-01');
    CREATE TABLE user_consents (user_id uuid, document text, version text);
    CREATE TABLE notification_prefs (user_id uuid PRIMARY KEY, email_enabled boolean NOT NULL DEFAULT false, push_enabled boolean NOT NULL DEFAULT false, updated_at timestamptz);
    CREATE TABLE supporter_profiles (user_id uuid PRIMARY KEY, status text DEFAULT 'ACTIVE', region_code text, skill_areas text[]);
    CREATE TABLE organizations (id uuid PRIMARY KEY, status text DEFAULT 'ACTIVE', vetting_status text DEFAULT 'APPROVED', application jsonb DEFAULT '{"purpose":"SUPPORT"}', prefecture text, issue_areas text[] DEFAULT '{PERSON:1}');
    CREATE TABLE organization_memberships (organization_id uuid, user_id uuid, status text DEFAULT 'ACTIVE');
    CREATE TABLE supporter_service_areas (id bigserial, organization_id uuid, region_code text, is_nationwide boolean DEFAULT false);
    CREATE TABLE regions (code text, country text, level text); INSERT INTO regions VALUES ('JP-13', 'JP', 'prefecture');
    CREATE TABLE cases (id uuid PRIMARY KEY, status text DEFAULT 'OPEN', visibility text DEFAULT 'LISTED', subject_type text DEFAULT 'PERSON', subject_organization_id uuid, owner_user_id uuid, assignee_user_id uuid, title text DEFAULT 'ひみつの題', description_free text DEFAULT 'ひみつの本文',
      is_sensitive boolean DEFAULT false, is_minor boolean DEFAULT false, consultee_withdrawn_at timestamptz, region_code text DEFAULT 'JP-13', intake_qna jsonb DEFAULT '{"indicators":["1.2.1"]}', created_at timestamptz DEFAULT now());
    CREATE TABLE offers (case_id uuid REFERENCES cases(id), supporter_kind text DEFAULT 'ORGANIZATION', supporter_user_id uuid, supporter_organization_id uuid, status text DEFAULT 'PENDING');
    INSERT INTO cases (id) VALUES ('${id(20)}');
  `)
  db.migrate('v2_42_match_notices.sql')
  ok('GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role')
})
after(() => { if (!skip) db.stop() })

const agree = (userId: string) => ok(`INSERT INTO user_consents VALUES ('${userId}', 'TERMS', '${CURRENT_TERMS_VERSION}'), ('${userId}', 'PRIVACY', '${CURRENT_PRIVACY_VERSION}'), ('${userId}', 'SUPPORTER_TERMS', '${CURRENT_SUPPORTER_TERMS_VERSION}')`)
beforeEach(() => {
  if (skip) return
  sent = []
  authenticators = []
  failing = false
  binding = true
  unreadable = ''
  me = STAFF
  country = 'JP'
  process.env.APP_ENV = 'production'
  delete process.env.BULK_MAIL_TEST_TO
  // STAFF = 承認された団体のメンバー、HELPER = 個人の支え手。どちらも受け取れる形
  ok(`TRUNCATE users, user_consents, notification_prefs, supporter_profiles, organizations, organization_memberships, supporter_service_areas, cases, offers, case_match_notices CASCADE;
    INSERT INTO users (id, auth_user_id) VALUES ('${STAFF}', '${STAFF}'), ('${HELPER}', '${HELPER}'), ('${ASKER}', '${ASKER}');
    INSERT INTO notification_prefs (user_id, email_enabled) VALUES ('${STAFF}', true), ('${HELPER}', true), ('${ASKER}', true);
    INSERT INTO organizations (id, prefecture) VALUES ('${ORG}', 'JP-13'); INSERT INTO organization_memberships VALUES ('${ORG}', '${STAFF}');
    INSERT INTO supporter_profiles VALUES ('${HELPER}', 'ACTIVE', 'JP-13', '{COMPANY:1}')`)
  agree(STAFF)
  agree(HELPER)
  agree(ASKER)
})
const addCase = (n: number, columns: Record<string, string> = {}) => {
  const all: Record<string, string> = { id: id(n), owner_user_id: ASKER, assignee_user_id: ASKER, ...columns }
  ok(`INSERT INTO cases (${Object.keys(all).join(', ')}) VALUES (${Object.values(all).map((v) => `'${v}'`).join(', ')})`)
}
const morning = async () => (await callApi('cron/match-mail', 'GET', { headers: { Authorization: 'Bearer cron' } })).body
// 次の日にする
const nextDay = () => ok("UPDATE case_match_notices SET noticed_at = noticed_at - interval '1 day'")
const got = () => sent.map((m) => `${m.to} ${m.text.match(/(\d+)件/)?.[1]}`).sort()

test('合う新しい相談の件数を 1 人 1 通で知らせ、次の日からは同じ相談を数えない', { skip }, async () => {
  addCase(21)
  addCase(22)
  addCase(23, { subject_type: 'COMPANY' })
  addCase(24, { region_code: 'JP-43' })
  assert.deepEqual(await morning(), { cases: 4, targets: 2, sent: 2 })
  assert.deepEqual(got(), ['u2@example.com 2', 'u3@example.com 1'])
  assert.doesNotMatch(JSON.stringify(sent), /ひみつ|JP-|CASE/)
  // 同じ日には、新しい相談が届いてから動いても送らない。次の日に送る
  addCase(25)
  assert.deepEqual(await morning(), { cases: 0, targets: 0, sent: 0 })
  nextDay()
  assert.deepEqual(await morning(), { cases: 1, targets: 1, sent: 1 })
  nextDay()
  assert.deepEqual(await morning(), { cases: 0, targets: 0, sent: 0 })
  assert.equal((await callApi('cron/match-mail', 'GET')).status, 401)
})

test('同時に 2 回動いても、2 通届かない', { skip }, async () => {
  addCase(21)
  const child = spawn(db.psql, db.args(), { stdio: ['pipe', 'ignore', 'ignore'] })
  child.stdin.end('BEGIN; SELECT claim_match_notices(); SELECT pg_sleep(0.8); COMMIT;')
  const done = new Promise((r) => child.on('exit', r))
  while (ok("SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()") === '0') await new Promise((r) => setTimeout(r, 20))
  // 先に動いた処理が印を付け終えるのを待ち、何も受け取らない
  assert.deepEqual(await morning(), { cases: 0, targets: 0, sent: 0 })
  assert.equal(await done, 0)
  nextDay()
  ok('DELETE FROM case_match_notices')
  await Promise.all([morning(), morning(), morning()])
  assert.deepEqual(got(), ['u2@example.com 1'])
})

test('受け取らない人・支える側として動けない人には送らない', { skip }, async () => {
  const cannot = [
    'UPDATE notification_prefs SET email_enabled = false', 'UPDATE notification_prefs SET match_email_enabled = false', 'DELETE FROM notification_prefs',
    "UPDATE users SET role = 'ADMIN'", 'UPDATE users SET withdrawn_at = now()', 'UPDATE users SET is_suspended = true', "UPDATE users SET age_years = 17, age_base_date = CURRENT_DATE",
    ...['TERMS', 'PRIVACY', 'SUPPORTER_TERMS'].map((d) => `UPDATE user_consents SET version = '2020-01-01' WHERE document = '${d}'`),
    "UPDATE organizations SET vetting_status = 'SUSPENDED'", "UPDATE organizations SET vetting_status = 'APPLIED'", "UPDATE organizations SET status = 'ARCHIVED'", "UPDATE organization_memberships SET status = 'LEFT'",
    // コーディネーターの契約だけの団体(朝のメールが別にある)
    `UPDATE organizations SET vetting_status = 'NOT_APPLIED', application = '{"purpose":"COORDINATOR"}'`,
    // 社会課題・活動地域が空
    "UPDATE organizations SET issue_areas = '{}'", 'UPDATE organizations SET prefecture = NULL',
  ]
  for (const [n, change] of cannot.entries()) {
    addCase(30 + n)
    ok(change)
    assert.deepEqual([(await morning()).cases, sent], [1, []], change)
    ok(`TRUNCATE users, notification_prefs, organizations, organization_memberships, user_consents, case_match_notices CASCADE; TRUNCATE cases CASCADE;
      INSERT INTO users (id, auth_user_id) VALUES ('${STAFF}', '${STAFF}'); INSERT INTO notification_prefs (user_id, email_enabled) VALUES ('${STAFF}', true);
      INSERT INTO organizations (id, prefecture) VALUES ('${ORG}', 'JP-13'); INSERT INTO organization_memberships VALUES ('${ORG}', '${STAFF}')`)
    agree(STAFF)
  }
  addCase(60)
  await morning()
  assert.deepEqual(got(), ['u2@example.com 1'])
})

test('機微・18歳未満の相談は、認証アプリの登録を済ませた団体のメンバーの件数にだけ入る', { skip }, async () => {
  addCase(21)
  addCase(22, { is_sensitive: 'true' })
  addCase(23, { is_minor: 'true' })
  await morning()
  assert.deepEqual(got(), ['u2@example.com 1'])
  const plain = sent[0].text
  ok('DELETE FROM case_match_notices')
  sent = []
  authenticators = [STAFF]
  await morning()
  assert.deepEqual(got(), ['u2@example.com 3'])
  // 入っていることが分かる言葉は、書かない
  assert.equal(sent[0].text.replace('3件', '1件'), plain)
})

test('本番のほかでは、試しの宛先にしか送らない', { skip }, async () => {
  for (const [testTo, expected] of [[undefined, []], ['u2@example.com', ['u2@example.com 1']]] as const) {
    process.env.APP_ENV = 'staging'
    if (testTo) process.env.BULK_MAIL_TEST_TO = testTo
    ok('TRUNCATE cases CASCADE')
    addCase(21)
    addCase(22, { subject_type: 'COMPANY' })
    await morning()
    assert.deepEqual(got(), expected)
  }
})

test('送り口がなければ印を付けない。送れなかったときは送り直さない', { skip }, async () => {
  addCase(21)
  binding = false
  assert.deepEqual(await morning(), { cases: 0, targets: 0, sent: 0 })
  binding = true
  failing = true
  assert.deepEqual(await morning(), { cases: 1, targets: 1, sent: 0 })
  failing = false
  nextDay()
  assert.deepEqual([(await morning()).cases, sent], [0, []])
})

test('宛先を読めなければ印を付けずに止まり、次に動いたときに送る。1 人のアドレスを読めなくても、ほかの人には送る', { skip }, async () => {
  addCase(21, { subject_type: 'COMPANY' })
  ok("UPDATE organizations SET issue_areas = '{COMPANY:1}'")
  unreadable = 'users'
  assert.deepEqual(await morning(), { error: 'failed' })
  assert.equal(ok('SELECT count(*) FROM case_match_notices'), '0')
  unreadable = STAFF
  assert.deepEqual(await morning(), { cases: 1, targets: 2, sent: 1 })
  assert.deepEqual(got(), ['u3@example.com 1'])
})

test('止めた個人の支え手には送らず、申し出た相談は数えず、団体が登録した活動地域だけを見る', { skip }, async () => {
  // 別の団体は全国。自分の団体は熊本だけ(所在地の東京は、登録があれば使わない)
  ok(`UPDATE supporter_profiles SET status = 'SUSPENDED'; INSERT INTO organizations (id, prefecture) VALUES ('${ORG_B}', 'JP-01');
    INSERT INTO supporter_service_areas (organization_id, region_code, is_nationwide) VALUES ('${ORG}', 'JP-43', false), ('${ORG_B}', NULL, true)`)
  addCase(21, { subject_type: 'COMPANY' })
  addCase(22)
  addCase(23, { region_code: 'JP-43' })
  addCase(25, { region_code: 'JP-43' })
  addCase(24, { region_code: 'JP-43' })
  ok(`INSERT INTO offers (case_id, supporter_user_id, supporter_organization_id, status) VALUES ('${id(24)}', '${STAFF}', '${ORG}', 'WITHDRAWN')`)
  await morning()
  assert.deepEqual(got(), ['u2@example.com 2'])
})

test('1 日の区切りは日本時間の 0 時', { skip }, () => {
  addCase(21)
  // Supabase の DB の時刻は UTC
  const claimed = () => JSON.parse(ok("SET TIME ZONE 'UTC'; SELECT claim_match_notices()").split('\n').pop()!).length
  // 今日の 0 時(日本時間)ちょうどに印を付けていれば返さず、その 1 秒前なら返す
  const mark = (offset: string) => ok(`DELETE FROM case_match_notices; INSERT INTO cases (id) VALUES ('${id(20)}') ON CONFLICT DO NOTHING; INSERT INTO case_match_notices VALUES ('${id(20)}', date_trunc('day', now() AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '${offset}')`)
  mark('0 seconds')
  assert.equal(claimed(), 0)
  mark('-1 second')
  assert.equal(claimed(), 1)
})

test('朝 8 時の処理に入っている', () => {
  const worker = readFileSync(join(process.cwd(), 'worker/index.ts'), 'utf8')
  assert.match(worker, /'0 23 \* \* \*': \[[^\]]*'\/api\/cron\/match-mail'/)
})

test('分類がまだの相談・一覧に出ない相談・受付中でない相談には印を付けず、分類し直した日・受付中に戻った日の朝に数える', { skip }, async () => {
  addCase(21, { intake_qna: '{"indicators":[]}' })
  addCase(22, { intake_qna: '{}' })
  addCase(23, { status: 'MATCHED' })
  addCase(24, { visibility: 'UNLISTED' })
  addCase(25, { consultee_withdrawn_at: '2026-12-01', status: 'CANCELLED' })
  assert.equal((await morning()).cases, 0)
  ok(`UPDATE cases SET intake_qna = '{"indicators":["1.2.1"]}'; UPDATE cases SET status = 'OPEN' WHERE status = 'MATCHED'`)
  assert.equal((await morning()).cases, 3)
})

test('移行は、今ある相談をすべて知らせ済みにする。流し直しても、新しい相談は知らせ済みにしない', { skip }, async () => {
  ok('DROP TABLE case_match_notices')
  addCase(21)
  db.migrate('v2_42_match_notices.sql')
  assert.equal(ok('SELECT count(*) FROM case_match_notices WHERE noticed_at IS NULL'), '1')
  addCase(22)
  db.migrate('v2_42_match_notices.sql')
  // 移行した日の朝でも送れる
  assert.deepEqual(await morning(), { cases: 1, targets: 1, sent: 1 })
  assert.match(db.sql('SELECT claim_match_notices()', 'service_role'), /^\[\]$/)
  for (const role of ['anon', 'authenticated']) {
    ok(`ALTER ROLE ${role} LOGIN`)
    assert.match(db.sql('SELECT claim_match_notices()', role), /permission denied/)
    assert.match(db.sql('SELECT * FROM case_match_notices', role), /permission denied/)
  }
})

test('「マイページ」の設定: 既定はオン。オフにすると、ほかの設定を変えずに、朝のメールだけが止まる', { skip }, async () => {
  const read = async () => (await callApi('me/notifications', 'GET')).body
  const guide = async () => (await callApi('support/match-mail', 'GET')).body
  assert.deepEqual([await read(), await guide()], [{ email: true, push: false, match: true }, { matchable: true, email: true, regionsListed: true }])
  assert.equal((await callApi('me/notifications', 'PATCH', { json: { match: false } })).status, 200)
  assert.deepEqual(await read(), { email: true, push: false, match: false })
  addCase(21)
  assert.deepEqual(await morning(), { cases: 1, targets: 0, sent: 0 })
  me = HELPER
  assert.equal((await callApi('me/notifications', 'PATCH', { json: { email: false } })).status, 200)
  assert.deepEqual([await read(), await guide()], [{ email: false, push: false, match: true }, { matchable: false, email: false, regionsListed: true }])
  country = 'ES'
  assert.deepEqual(await guide(), { matchable: false, email: false, regionsListed: false })
  me = id(9)
  assert.deepEqual(await read(), { email: false, push: false, match: true })
})
