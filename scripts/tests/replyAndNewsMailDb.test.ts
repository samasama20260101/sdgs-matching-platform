// 返事を待っているやりとりの数え方と、メールを 2 通送らない守り(#241)を、本物の Postgres で確かめる。実行: npm run test:units
//   1. open_reply_waits・queue_news_mail・claim_news_mail(migrations/v2_34)
//   2. 送る処理(src/lib/server/replyReminders.ts・newsMail.ts)を、同じ DB と偽物のメールの送り口で動かし、何度呼んでも 1 通しか出ないこと
import { test, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'

const db = disposablePostgres('replyAndNewsMailDb', 55433)
const { skip, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CASE = id(1), ORG = id(2), ORG_B = id(3), POST = id(4)
const OWNER = id(10), MEMBER = id(11), HELPER = id(12)

before(() => {
  if (skip) return
  db.start()
  // 移行とアプリが使う列だけの表
  ok(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE users (id uuid PRIMARY KEY, auth_user_id uuid, locale text DEFAULT 'ja', withdrawn_at timestamptz, is_suspended boolean DEFAULT false, age_years int DEFAULT 40, age_base_date date DEFAULT '2026-01-01');
    CREATE TABLE notification_prefs (user_id uuid PRIMARY KEY, email_enabled boolean NOT NULL);
    CREATE TABLE supporter_profiles (user_id uuid PRIMARY KEY, status text DEFAULT 'ACTIVE');
    CREATE TABLE organizations (id uuid PRIMARY KEY, name text, status text DEFAULT 'ACTIVE', vetting_status text DEFAULT 'APPROVED', contact_email text);
    CREATE TABLE organization_memberships (organization_id uuid, user_id uuid, status text DEFAULT 'ACTIVE', role text DEFAULT 'OWNER', joined_at timestamptz DEFAULT now());
    CREATE TABLE coordinator_contracts (organization_id uuid, status text, starts_on date, ends_on date, end_reason text, closed_at timestamptz);
    CREATE TABLE cases (id uuid PRIMARY KEY, status text DEFAULT 'MATCHED', visibility text DEFAULT 'LISTED', subject_type text DEFAULT 'COMPANY', subject_organization_id uuid, owner_user_id uuid, assignee_user_id uuid,
      is_sensitive boolean DEFAULT false, is_minor boolean DEFAULT false, consultee_withdrawn_at timestamptz, supporter_resolved_at timestamptz);
    CREATE TABLE offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), status text DEFAULT 'ACCEPTED', accepted_at timestamptz, supporter_kind text DEFAULT 'ORGANIZATION',
      supporter_user_id uuid, created_by_user_id uuid, supporter_organization_id uuid);
    CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), message_type text DEFAULT 'USER', sender_role_snapshot text, created_at timestamptz NOT NULL);
    CREATE TABLE news_posts (id uuid PRIMARY KEY, title text, body text, status text);
  `)
  for (let i = 0; i < 2; i++) db.migrate('v2_34_reply_reminders_and_news_mail.sql')
})
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  ok('TRUNCATE users, notification_prefs, supporter_profiles, organizations, organization_memberships, coordinator_contracts, cases, offers, messages, news_posts, reply_reminder_mails CASCADE')
  sentTo = []
  failWith = null
})

const say = (side: 'CONSULTEE' | 'SUPPORTER', when: string, type = 'USER') => ok(`INSERT INTO messages (case_id, sender_role_snapshot, created_at, message_type) VALUES ('${CASE}', '${side}', '${when}+09', '${type}')`)
const waits = () => ok(`SET timezone = 'Asia/Tokyo'; SELECT string_agg(coalesce(supporter_organization_id::text, 'individual') || ' ' || to_char(waiting_since, 'MM-DD HH24:MI'), ', ' ORDER BY waiting_since, supporter_organization_id) FROM open_reply_waits()`)

test('待っているのは、支え手が最後に書いたあとの、相談する側の最初のメッセージから', { skip }, () => {
  ok(`INSERT INTO cases (id) VALUES ('${CASE}'); INSERT INTO offers (case_id, supporter_organization_id, accepted_at) VALUES ('${CASE}', '${ORG}', '2026-12-01')`)
  assert.equal(waits(), '')
  say('CONSULTEE', '2026-12-02 09:00')
  say('CONSULTEE', '2026-12-03 09:00')
  assert.equal(waits(), `${ORG} 12-02 09:00`)
  // 運営の知らせ(SYSTEM)は返事に数えない
  say('SUPPORTER', '2026-12-04 09:00', 'SYSTEM')
  assert.equal(waits(), `${ORG} 12-02 09:00`)
  say('SUPPORTER', '2026-12-04 10:00')
  assert.equal(waits(), '')
  say('CONSULTEE', '2026-12-05 09:00')
  // あとから招かれた支え手は、選ばれたときから。申し出の途中・取り下げた支え手は数えない
  ok(`INSERT INTO offers (case_id, supporter_organization_id, accepted_at) VALUES ('${CASE}', '${ORG_B}', '2026-12-06 09:00+09'); INSERT INTO offers (case_id, supporter_organization_id, status) VALUES ('${CASE}', '${id(9)}', 'PENDING')`)
  assert.equal(waits(), `${ORG} 12-05 09:00, ${ORG_B} 12-06 09:00`)
  // 解決を報告したら、待っていない。報告のあとに書かれたら、また待つ
  ok(`UPDATE cases SET supporter_resolved_at = '2026-12-07 09:00+09'`)
  assert.equal(waits(), '')
  say('CONSULTEE', '2026-12-08 09:00')
  assert.equal(waits(), `${ORG} 12-08 09:00, ${ORG_B} 12-08 09:00`)
  for (const set of ["status = 'RESOLVED'", "status = 'MATCHED', consultee_withdrawn_at = now()"]) {
    ok(`UPDATE cases SET ${set}`)
    assert.equal(waits(), '')
  }
})

// ---------------------------------------------------------------------------
// 送る処理。supabase-js の代わりに、使う形だけを SQL に直して同じ DB に流す
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
const lit = (v: unknown): string => (v === null || v === undefined ? 'NULL' : Array.isArray(v) ? `ARRAY[${v.map(lit).join(',')}]::uuid[]` : typeof v === 'object' ? `'${JSON.stringify(v)}'` : `'${String(v).replaceAll("'", "''")}'`)
const rowsOf = (query: string): Row[] => JSON.parse(ok(`WITH q AS (${query}) SELECT coalesce(json_agg(q), '[]') FROM q`))
class Query {
  private where: string[] = []
  private one = false
  private kind = 'select'
  private values = ''
  constructor(private table: string) {}
  select() { return this }
  order() { return this }
  limit() { return this }
  range() { return this }
  maybeSingle() { this.one = true; return this }
  eq(k: string, v: unknown) { this.where.push(`${k} = ${lit(v)}`); return this }
  is(k: string, v: unknown) { this.where.push(`${k} IS ${lit(v)}`); return this }
  lt(k: string, v: unknown) { this.where.push(`${k} < ${lit(v)}`); return this }
  in(k: string, v: unknown[]) { this.where.push(v.length ? `${k}::text IN (${v.map(lit).join(',')})` : 'false'); return this }
  match(o: Row) { for (const [k, v] of Object.entries(o)) this.eq(k, v); return this }
  delete() { this.kind = 'delete'; return this }
  update(v: Row) { this.kind = 'update'; this.values = Object.entries(v).map(([k, x]) => `${k} = ${lit(x)}`).join(', '); return this }
  upsert(v: Row | Row[]) {
    const list = [v].flat()
    this.kind = 'insert'
    this.values = `(${Object.keys(list[0]).join(', ')}) VALUES ${list.map((r) => `(${Object.values(r).map(lit).join(', ')})`).join(', ')}`
    return this
  }
  then(resolve: (r: { data: unknown; error: null }) => unknown) {
    const where = this.where.length ? ` WHERE ${this.where.join(' AND ')}` : ''
    const data = rowsOf(this.kind === 'select' ? `SELECT * FROM ${this.table}${where}`
      : this.kind === 'insert' ? `INSERT INTO ${this.table} ${this.values} ON CONFLICT DO NOTHING RETURNING *`
        : this.kind === 'update' ? `UPDATE ${this.table} SET ${this.values}${where} RETURNING *` : `DELETE FROM ${this.table}${where} RETURNING *`)
    return Promise.resolve({ data: this.one ? data[0] ?? null : data, error: null }).then(resolve)
  }
}
const emailOf = (authId: string) => `u${Number(authId.slice(-12))}@example.com`
const supabaseAdmin = {
  from: (table: string) => new Query(table),
  rpc: (name: string, args: Row) => {
    const call = `${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})`
    const run = async () => (name === 'queue_news_mail' ? { data: ok(`SELECT ${call}`) === 't', error: null } : { data: JSON.parse(ok(`WITH q AS (SELECT * FROM ${call}) SELECT coalesce(json_agg(q), '[]') FROM q`)) as Row[], error: null })
    return { range: run, then: (resolve: (r: unknown) => unknown) => run().then(resolve) }
  },
  auth: { admin: {
    getUserById: async (authId: string) => ({ data: { user: { email: emailOf(authId) } }, error: null }),
    listUsers: async () => ({ data: { users: rowsOf('SELECT auth_user_id AS id FROM users').map((u) => ({ id: u.id, email: emailOf(u.id as string), email_confirmed_at: u.id === id(29) ? null : '2026-01-01' })) }, error: null }),
  } },
}
let sentTo: string[] = []
let failWith: { to: string; code: string } | null = null
const EMAIL = { send: async (m: { to: string; subject: string; text: string }) => {
  if (failWith && failWith.to === m.to) throw Object.assign(new Error('x'), { code: failWith.code })
  assert.match(m.subject, /明日もsamasama/)
  sentTo.push(m.to)
  return { messageId: 'x' }
} }
const STUBS: Record<string, unknown> = { 'server-only': {}, '@/lib/supabase/server': { supabaseAdmin }, '@opennextjs/cloudflare': { getCloudflareContext: async () => ({ env: { EMAIL } }) } }
const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown }
const load = loader._load
loader._load = (request, ...rest) => STUBS[request] ?? load(request, ...rest)
process.env.NOTIFY_FROM_EMAIL = '明日もsamasama <no-reply@example.com>'
process.env.APP_ENV = 'production'
const server = <T>(file: string) => import(join(process.cwd(), 'src/lib/server', file)) as Promise<T>
const remind = async (now: string) => {
  sentTo = []
  await (await server<{ sendReplyReminders: (now: Date) => Promise<unknown> }>('replyReminders.ts')).sendReplyReminders(new Date(`${now}+09:00`))
  return sentTo.sort()
}

// 団体の相談 1 件(受け持つメンバーは MEMBER、連絡先は office)と、個人の支え手(HELPER)が一緒に進めている
function supportedCase() {
  ok(`INSERT INTO users (id, auth_user_id) VALUES ('${OWNER}', '${OWNER}'), ('${MEMBER}', '${MEMBER}'), ('${HELPER}', '${HELPER}');
    INSERT INTO notification_prefs VALUES ('${OWNER}', true), ('${MEMBER}', true), ('${HELPER}', true);
    INSERT INTO supporter_profiles VALUES ('${HELPER}');
    INSERT INTO organizations (id, name, contact_email) VALUES ('${ORG}', '団体', 'office@example.com');
    INSERT INTO organization_memberships (organization_id, user_id) VALUES ('${ORG}', '${MEMBER}');
    INSERT INTO cases (id, owner_user_id, assignee_user_id) VALUES ('${CASE}', '${OWNER}', '${OWNER}');
    INSERT INTO offers (case_id, supporter_user_id, supporter_organization_id, accepted_at) VALUES ('${CASE}', '${MEMBER}', '${ORG}', '2026-12-01');
    INSERT INTO offers (case_id, supporter_kind, supporter_user_id, accepted_at) VALUES ('${CASE}', 'INDIVIDUAL', '${HELPER}', '2026-12-01')`)
  say('CONSULTEE', '2026-12-14 10:00')
}
const EVERYONE = ['office@example.com', emailOf(HELPER), emailOf(MEMBER)].sort()

test('リマインド: 24 時間で 1 回、3 営業日を過ぎたら営業日ごとに 1 回。同じ日に何度動いても 1 通', { skip }, async () => {
  supportedCase()
  assert.deepEqual(await remind('2026-12-15T09:00:00'), [])
  assert.deepEqual(await remind('2026-12-15T10:00:00'), EVERYONE)
  for (const again of ['2026-12-15T10:00:00', '2026-12-15T20:00:00', '2026-12-16T08:00:00', '2026-12-17T20:00:00']) assert.deepEqual(await remind(again), [], again)
  assert.deepEqual(await remind('2026-12-18T08:00:00'), EVERYONE)
  assert.deepEqual(await remind('2026-12-18T09:00:00'), [])
  // 土日は送らない。次に送るのは月曜
  for (const weekend of ['2026-12-19T08:00:00', '2026-12-20T08:00:00']) assert.deepEqual(await remind(weekend), [], weekend)
  assert.deepEqual(await remind('2026-12-21T08:00:00'), EVERYONE)
  // 返事を書いたら止まる。次のメッセージは、また 24 時間から
  say('SUPPORTER', '2026-12-21 12:00')
  assert.deepEqual(await remind('2026-12-22T08:00:00'), [])
  say('CONSULTEE', '2026-12-22 09:00')
  assert.deepEqual(await remind('2026-12-23T09:00:00'), EVERYONE)
  // やりとりを消したら(退会)、知らせた記録も消える
  ok('DELETE FROM messages')
  assert.equal(ok('SELECT count(*) FROM reply_reminders'), '0')
})

test('リマインド: 2 つ同時に動いても 1 通ずつ', { skip }, async () => {
  supportedCase()
  const { sendReplyReminders } = await server<{ sendReplyReminders: (now: Date) => Promise<unknown> }>('replyReminders.ts')
  const now = new Date('2026-12-18T08:00:00+09:00')
  await Promise.all([sendReplyReminders(now), sendReplyReminders(now)])
  assert.deepEqual(sentTo.sort(), EVERYONE)
})

test('リマインド: 止めた人・開けなくなった人・同じアドレスの連絡先には送らない', { skip }, async () => {
  const now = '2026-12-18T08:00:00'
  for (const [change, expected] of [
    [`UPDATE notification_prefs SET email_enabled = false WHERE user_id = '${MEMBER}'`, ['office@example.com', emailOf(HELPER)]],
    [`UPDATE organizations SET contact_email = NULL`, [emailOf(HELPER), emailOf(MEMBER)]],
    [`UPDATE organizations SET contact_email = 'U11@example.com'`, [emailOf(HELPER), emailOf(MEMBER)]],
    [`UPDATE organizations SET vetting_status = 'SUSPENDED'`, [emailOf(HELPER)]],
    [`UPDATE organization_memberships SET status = 'LEFT'`, ['office@example.com', emailOf(HELPER)]],
    [`UPDATE supporter_profiles SET status = 'SUSPENDED'`, ['office@example.com', emailOf(MEMBER)]],
    [`UPDATE cases SET is_sensitive = true`, ['office@example.com', emailOf(MEMBER)]],
    [`UPDATE users SET age_years = 16 WHERE id = '${HELPER}'`, ['office@example.com', emailOf(MEMBER)]],
    [`UPDATE cases SET consultee_withdrawn_at = now()`, []],
  ] as const) {
    ok('TRUNCATE users, notification_prefs, supporter_profiles, organizations, organization_memberships, cases, offers, messages, reply_reminder_mails CASCADE')
    supportedCase()
    ok(change)
    assert.deepEqual(await remind(now), [...expected].sort(), change)
  }
})

test('リマインド: 上限で送れなかった分は次の回に送り、届いたか分からない分は送り直さない', { skip }, async () => {
  mock.method(console, 'error', () => undefined)
  supportedCase()
  failWith = { to: emailOf(MEMBER), code: 'E_DAILY_LIMIT_EXCEEDED' }
  assert.ok(!(await remind('2026-12-18T08:00:00')).includes(emailOf(MEMBER)))
  failWith = { to: emailOf(MEMBER), code: 'E_DELIVERY_FAILED' }
  assert.deepEqual(await remind('2026-12-18T09:00:00'), [])
  failWith = null
  assert.deepEqual(await remind('2026-12-18T10:00:00'), [])
})

test('本番のほかでは、試しの宛先にだけ送る', { skip }, async () => {
  supportedCase()
  process.env.APP_ENV = 'staging'
  try {
    assert.deepEqual(await remind('2026-12-18T08:00:00'), [])
    process.env.BULK_MAIL_TEST_TO = emailOf(HELPER)
    assert.deepEqual(await remind('2026-12-18T09:00:00'), [emailOf(HELPER)])
  } finally {
    process.env.APP_ENV = 'production'
    delete process.env.BULK_MAIL_TEST_TO
  }
})

// 20 = 受け取る設定 / 21〜24 = オフ / 28 = 退会した / 29 = アドレスを確かめていない
function readers() {
  ok(`INSERT INTO users (id, auth_user_id, withdrawn_at) VALUES ${[20, 21, 22, 23, 24, 28, 29].map((n) => `('${id(n)}', '${id(n)}', ${n === 28 ? 'now()' : 'NULL'})`).join(', ')};
    INSERT INTO notification_prefs VALUES ('${id(20)}', true), ('${id(21)}', false);
    INSERT INTO news_posts VALUES ('${POST}', '題', '本文', 'PUBLISHED')`)
}
type News = typeof import('../../src/lib/server/newsMail')
const TO = (...n: number[]) => n.map((x) => emailOf(id(x)))

test('お知らせ: 選んだ相手にだけ送り、もう一度作れない', { skip }, async () => {
  const { queueNewsMail, deliverNewsMail, loadNewsMailing, newsMailRecipients } = await server<News>('newsMail.ts')
  readers()
  const all = await newsMailRecipients()
  assert.deepEqual([all.ALL.length, all.OPTED_IN.length], [5, 1])
  assert.equal(await queueNewsMail(POST, 'OPTED_IN', id(20)), 1)
  await deliverNewsMail(POST, 5000)
  assert.deepEqual(sentTo, TO(20))
  assert.equal(await queueNewsMail(POST, 'ALL', id(20)), null)
  await deliverNewsMail(POST, 5000)
  assert.deepEqual(sentTo, TO(20))
  const mailing = await loadNewsMailing(POST)
  assert.deepEqual([mailing?.audience, mailing?.sent, mailing?.pending, mailing?.uncertain], ['OPTED_IN', 1, 0, 0])
})

test('お知らせ: 途中で失敗しても、送った人には 2 通目が届かない', { skip }, async () => {
  mock.method(console, 'error', () => undefined)
  const { queueNewsMail, deliverNewsMail, resumeNewsMailings, loadNewsMailing } = await server<News>('newsMail.ts')
  readers()
  await queueNewsMail(POST, 'ALL', id(20))
  // 前の処理が、21 に送り始めたところで落ちた
  ok(`UPDATE news_mail_recipients SET state = 'SENDING', attempted_at = now() - interval '1 hour' WHERE user_id = '${id(21)}'`)
  failWith = { to: emailOf(id(23)), code: 'E_DAILY_LIMIT_EXCEEDED' }
  await deliverNewsMail(POST, 5000)
  assert.deepEqual(sentTo.sort(), TO(20, 22, 24))
  // 公開をやめているあいだは送らない
  failWith = null
  ok(`UPDATE news_posts SET status = 'DRAFT'`)
  await resumeNewsMailings(5000)
  assert.equal(sentTo.length, 3)
  ok(`UPDATE news_posts SET status = 'PUBLISHED'`)
  await Promise.all([resumeNewsMailings(5000), deliverNewsMail(POST, 5000)])
  assert.deepEqual(sentTo.sort(), TO(20, 22, 23, 24))
  const mailing = await loadNewsMailing(POST)
  assert.deepEqual([mailing?.sent, mailing?.pending, mailing?.uncertain], [4, 0, 1])
})

test('運営が止めた人には、知らせ・朝のメール・お知らせを送らない。戻すと、また届く。アドレスが変わった知らせは送る', { skip }, async () => {
  const { notifyUsers, notifyNudged, sendCoordinatorMorning } = await server<typeof import('../../src/lib/server/notifyUser')>('notifyUser.ts')
  const { queueNewsMail, deliverNewsMail, newsMailRecipients } = await server<News>('newsMail.ts')
  const { notifyEmailChanged } = await server<typeof import('../../src/lib/server/emailChangedNotice')>('emailChangedNotice.ts')
  readers()
  ok(`UPDATE notification_prefs SET email_enabled = true; UPDATE users SET is_suspended = true WHERE id = '${id(20)}'`)
  const people = [id(20), id(21)]
  const section = [{ organizationId: ORG, label: '担当', breakdown: false, fresh: { total: 1, region: 1, area: 0, both: 0 }, waiting: 1, locked: 0 }]
  const notices = async () => [
    (await notifyUsers(people, 'NEW_OFFER')).sort(), (await notifyNudged(people, { caseId: CASE, displayId: 'CASE-1', coordinatorName: '団体', organizationId: ORG })).sort(),
    await sendCoordinatorMorning(new Map(people.map((p) => [p, section]))),
  ]
  assert.deepEqual(await notices(), [TO(21), TO(21), 1])
  assert.deepEqual([(await newsMailRecipients()).ALL.includes(id(20)), (await newsMailRecipients()).OPTED_IN], [false, [id(21)]])
  ok(`UPDATE users SET is_suspended = false`)
  assert.deepEqual(await notices(), [TO(20, 21), TO(20, 21), 2])
  // 宛先を作ったあとに止めた
  await queueNewsMail(POST, 'OPTED_IN', id(21))
  ok(`UPDATE users SET is_suspended = true WHERE id = '${id(20)}'`)
  sentTo = []
  await deliverNewsMail(POST, 5000)
  assert.deepEqual(sentTo, TO(21))
  assert.equal(ok(`SELECT state FROM news_mail_recipients WHERE user_id = '${id(20)}'`), 'SKIPPED')
  // 本人を守るための知らせは、止めた人にも届く(ログインのコードは Supabase の Auth が送るので、ここは通らない)
  assert.equal(await notifyEmailChanged(emailOf(id(20)), 'ja'), true)
})

test('お知らせ: 同時に取り出しても、同じ人は 1 回だけ', { skip }, () => {
  readers()
  ok(`SELECT queue_news_mail('${POST}', 'ALL', NULL, ARRAY(SELECT id FROM users))`)
  const claim = `for i in 1 2 3 4; do "${db.psql}" ${db.args().map((a) => `'${a}'`).join(' ')} -c "SELECT user_id FROM claim_news_mail('${POST}', 2)" & done; wait`
  const out = spawnSync('bash', ['-c', claim], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean)
  assert.equal(out.length, 7)
  assert.equal(new Set(out).size, 7)
  // 公開していないお知らせには作らない
  ok(`INSERT INTO news_posts VALUES ('${id(5)}', '題', '本文', 'DRAFT')`)
  assert.equal(ok(`SELECT queue_news_mail('${id(5)}', 'ALL', NULL, ARRAY['${id(20)}']::uuid[])`), 'f')
})
