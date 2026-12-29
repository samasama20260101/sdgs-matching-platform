// 保存のあとで返事が端末に届かず、もう一度押されても、同じ相談・代理の登録・やりとり・お問い合わせを 2 件にしない(migrations/v2_35)。
// 本物の API を使い捨ての Postgres につなぎ、同じ印で 2 回送って確かめる。実行: npm run test:units
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { parseSubmissionId, submissionMaterial } from '../../src/lib/domain/submission'

const db = disposablePostgres('submissionOnce', 55434)
const { skip, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1), ORG = id(2), CASE = id(3)
const KEY = 'Idempotency-Key'

let notices: string[] = []
let classified = 0
let captchaChecks = 0
let counted = 0
// 表に行を入れる SQL を流したときに、続きの処理がもう after に渡してあったか
let handedOver: Record<string, boolean> = {}
const auth = { appUser: { id: ME }, authUser: {}, aal: 'aal2', consents: { supporter: true } }
const { runAfter, waiting } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db, (table) => { handedOver[table] ??= waiting() > 0 }) },
  '@/lib/api/auth': { requireActiveAppUser: async () => auth, getBearerToken: () => null },
  '@/lib/server/supportAuth': { requireFace: async () => ({ userId: ME, rf: { face: { kind: 'ORGANIZATION', organizationId: ORG, organizationApproved: true } } }), caseBlockedResponse: () => null },
  '@/lib/server/caseAccess': { resolveCaseAccess: async () => ({ role: 'CONSULTEE', canDecide: true, caseRow: JSON.parse(ok(`SELECT row_to_json(c) FROM cases c WHERE id = '${CASE}'`)) }) },
  // AI の分類を待つあいだに、2 回目の送信が来る
  '@/lib/server/caseAi': { classifyConsultation: async () => { classified += 1; await new Promise((r) => setTimeout(r, 100)); return { ok: true, title: '題', urgent: false, sensitive: false, indicators: [{ id: '1.2.1', confidence: 0.9, reason: 'x' }] } } },
  '@/lib/server/suggestions': { generateSuggestions: async () => { notices.push('suggest'); return true } },
  '@/lib/server/opsNotify': { notifyOps: async (n: { kind: string }) => { notices.push(n.kind) } },
  '@/lib/server/myCases': { listMyCases: async () => [] },
  '@/lib/server/municipalities': { municipalityAllowed: async () => true },
  '@/lib/server/notifyUser': { chosenSupporterUserIds: async () => [id(9)], consulteeUserIds: async () => [ME], notifyUsers: async () => { notices.push('mail') } },
  '@/lib/server/turnstile': { verifyTurnstile: async () => { captchaChecks += 1; return 'passed' } },
  '@/lib/server/rateLimit': { allowedByRateLimit: async () => { counted += 1; return true } },
  '@/lib/faces': { loadFaces: async () => ({ organizations: [] }) },
})

before(() => {
  if (skip) return
  db.start()
  // 処理が使う列だけの表
  ok(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE users (id uuid PRIMARY KEY, display_name text, age_years int, age_base_date date, region_country text, region_code text, municipality_code text, locale text DEFAULT 'ja');
    CREATE TABLE organizations (id uuid PRIMARY KEY, name text);
    CREATE SEQUENCE numbers;
    CREATE TABLE cases (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), display_id text DEFAULT 'C-' || nextval('numbers'), owner_user_id uuid, assignee_user_id uuid, proxy_organization_id uuid, proxy_by_user_id uuid, proxy_consented_at timestamptz,
      subject_type text, subject_organization_id uuid, title text, description_free text, urgency text, status text DEFAULT 'OPEN', visibility text, intake_qna jsonb, region_country text, region_code text, municipality_code text, locale text,
      is_minor boolean, is_sensitive boolean, sensitive_reasons text[], affected_population int, entry_channel text, entry_code text, ai_sdg_suggestion jsonb, suggestions_generated_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    CREATE TABLE case_indicators (case_id uuid REFERENCES cases(id), indicator_code text, source text, status text, confidence real, reason text, UNIQUE (case_id, indicator_code, source));
    CREATE TABLE case_handover_codes (case_id uuid NOT NULL UNIQUE REFERENCES cases(id), code_hash text NOT NULL UNIQUE, expires_at timestamptz, created_by_user_id uuid);
    CREATE TABLE case_suggestions (case_id uuid);
    CREATE TABLE case_addenda (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), kind text DEFAULT 'ADDENDUM', seq smallint CHECK (seq BETWEEN 1 AND 3), body text, created_by_user_id uuid, created_at timestamptz DEFAULT now(), UNIQUE (case_id, seq));
    CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid REFERENCES cases(id), sender_user_id uuid, sender_organization_id uuid, sender_display_name_snapshot text, sender_organization_name_snapshot text,
      sender_role_snapshot text, content text, message_type text, original_language text, created_at timestamptz DEFAULT now());
    CREATE TABLE inquiries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), display_id text, user_id uuid, role text, name text, email text, organization text, phone text, category text, message text);
    CREATE FUNCTION number_inquiry() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.display_id := ''INQ-'' || nextval(''numbers''); RETURN NEW; END';
    CREATE TRIGGER number_inquiry BEFORE INSERT ON inquiries FOR EACH ROW EXECUTE FUNCTION number_inquiry();
    CREATE TABLE audit_logs (actor_user_id uuid, organization_id uuid, action text, target_table text, target_id uuid, metadata jsonb);
  `)
  for (let i = 0; i < 2; i++) db.migrate('v2_35_submission_keys.sql')
})
after(() => { if (!skip) db.stop() })
beforeEach(async () => {
  if (skip) return
  await runAfter()
  ok(`TRUNCATE users, organizations, cases, case_indicators, case_handover_codes, case_addenda, case_suggestions, messages, inquiries, audit_logs;
    INSERT INTO users (id, display_name, age_years, age_base_date, region_country) VALUES ('${ME}', 'わたし', 40, '2026-01-01', 'JP')`)
  notices = []
  handedOver = {}
  classified = captchaChecks = counted = 0
})
const count = (table: string) => Number(ok(`SELECT count(*) FROM ${table}`))
const send = (path: string, json: unknown, key: string | null, params?: Record<string, string>) => callApi(path, 'POST', { json, params, headers: key ? { [KEY]: key } : {} })

const words = { subjectType: 'PERSON', description: '家賃が払えない' }

test('相談: 押し直しても 1 件で、1 回目の相談を返す。知らせも 1 回だけ', { skip }, async () => {
  const first = await send('cases', words, id(50))
  const again = await send('cases', words, id(50))
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.deepEqual(again, first)
  await runAfter()
  assert.deepEqual([count('cases'), count('case_indicators'), classified, notices], [1, 1, 1, ['suggest', 'NEW_CASE']])
})

test('相談: 1 回目が AI の分類を待っているあいだに押し直されても 1 件', { skip }, async () => {
  const [a, b] = await Promise.all([send('cases', words, id(50)), send('cases', words, id(50))])
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.deepEqual(a, b)
  await runAfter()
  assert.deepEqual([count('cases'), notices], [1, ['suggest', 'NEW_CASE']])
})

test('相談: 3 件目の返事が届かなくても、押し直しを上限で断らない', { skip }, async () => {
  for (const n of [51, 52, 53]) assert.equal((await send('cases', words, id(n))).status, 200)
  assert.equal((await send('cases', words, id(53))).status, 200)
  assert.equal((await send('cases', words, id(54))).body.code, 'ACTIVE_LIMIT')
  assert.equal(count('cases'), 3)
})

test('相談: 書き直した文と、印のない送信は、別の相談として受ける', { skip }, async () => {
  const first = await send('cases', words, id(50))
  const edited = await send('cases', { ...words, description: '家賃と電気代が払えない' }, id(50))
  assert.notEqual(edited.body.id, first.body.id)
  ok("UPDATE cases SET status = 'CANCELLED'")
  for (let i = 0; i < 2; i++) assert.equal((await send('cases', words, null)).status, 200)
  assert.equal((await send('cases', words, 'not-a-uuid')).status, 200)
  assert.equal(count('cases'), 5)
})

const proxy = { face: `org:${ORG}`, displayName: '花子', isMinor: false, country: 'JP', regionCode: 'JP-43', words: '家賃が払えない', locale: 'ja', consent: true }
test('代理の登録: 押し直しても 1 件で、同じ引き継ぎコードを返す', { skip }, async () => {
  const first = await send('support/proxy', proxy, id(50))
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.equal(ok('SELECT code_hash FROM case_handover_codes'), createHash('sha256').update(`samasama-handover:${first.body.code}`).digest('hex'))
  const again = await send('support/proxy', proxy, id(50))
  assert.deepEqual([again.body.id, again.body.code, Date.parse(again.body.expiresAt as string)], [first.body.id, first.body.code, Date.parse(first.body.expiresAt as string)])
  // コードを保存できないまま途切れていたら、押し直したときに保存する
  ok('DELETE FROM case_handover_codes')
  const third = await send('support/proxy', proxy, id(50))
  assert.deepEqual([third.body.code, count('case_handover_codes')], [first.body.code, 1])
  await runAfter()
  // 提案も、ふつうの相談と同じく、届けた直後に 1 回だけ作る
  assert.deepEqual([count('cases'), count('audit_logs'), notices], [1, 1, ['suggest', 'NEW_CASE']])
  // 別の登録のコードは違う
  assert.notEqual((await send('support/proxy', proxy, id(51))).body.code, first.body.code)
})

test('やりとり: 押し直しても 1 通。相談が終わったあとでも、届いた文として返す', { skip }, async () => {
  ok(`INSERT INTO cases (id, status) VALUES ('${CASE}', 'MATCHED')`)
  const post = (key: string) => send('cases/[id]/messages', { content: 'はい' }, key, { id: CASE })
  const [first, again] = await Promise.all([post(id(50)), post(id(50))])
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.deepEqual(again, first)
  // 同じ文でも、次の送信は別の 1 通
  assert.notEqual((await post(id(51))).body.id, first.body.id)
  ok("UPDATE cases SET status = 'RESOLVED'")
  assert.deepEqual(await post(id(50)), first)
  assert.equal((await post(id(52))).status, 409)
  await runAfter()
  assert.deepEqual([count('messages'), notices], [2, ['mail', 'mail']])
})

test('お問い合わせ: 押し直しても 1 件。受け付け済みの分は、ボットよけでも回数でも断らない', { skip }, async () => {
  const inquiry = { name: '花子', email: 'hanako@example.com', organization: '', category: 'その他', message: 'こんにちは' }
  const first = await send('contact', { ...inquiry, turnstileToken: 'a' }, id(50))
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.deepEqual(await send('contact', { ...inquiry, turnstileToken: 'b' }, id(50)), first)
  await runAfter()
  assert.deepEqual([count('inquiries'), notices, captchaChecks, counted], [1, ['NEW_INQUIRY'], 1, 2])
})

test('書き足し: 押し直しても 1 件で、受け付け済みとして返す', { skip }, async () => {
  ok(`INSERT INTO cases (id, display_id, status, subject_type, title, description_free, intake_qna, is_minor, is_sensitive, sensitive_reasons, suggestions_generated_at) VALUES ('${CASE}', 'C-1', 'OPEN', 'PERSON', '題', '家賃が払えない', '{}', false, false, '{}', now())`)
  const post = (key: string | null, body = '先月から') => send('cases/[id]/addenda', { body }, key, { id: CASE })
  assert.deepEqual([await post(id(50)), await post(id(50))], [{ status: 200, body: { ok: true } }, { status: 200, body: { ok: true } }])
  await runAfter()
  assert.deepEqual([count('case_addenda'), classified, notices], [1, 1, ['suggest']])
  // 別の書き足しは、提案を作り直しているあいだは今までどおり断る。0 件のまま作り終えても、押し直しでは増えない
  assert.equal((await post(id(51))).body.code, 'PENDING')
  ok('UPDATE cases SET suggestions_generated_at = now()')
  assert.equal((await post(id(50))).status, 200)
  assert.equal(count('case_addenda'), 1)
  assert.equal((await post(id(51), '仕事を探したい')).status, 200)
  assert.equal(count('case_addenda'), 2)
})

test('保存を待つあいだに応答の処理が止まっても、続き(知らせなど)まで進むように、先に after に渡してある', { skip }, async () => {
  ok(`INSERT INTO cases (id, display_id, status, subject_type, description_free, intake_qna, is_sensitive, sensitive_reasons, suggestions_generated_at) VALUES ('${CASE}', 'C-1', 'OPEN', 'PERSON', 'x', '{}', false, '{}', now())`)
  const inquiry = { name: '花子', email: 'hanako@example.com', organization: '', category: 'その他', message: 'こんにちは' }
  const calls: [string, () => Promise<{ status: number }>][] = [
    ['case_addenda', () => send('cases/[id]/addenda', { body: '先月から' }, id(50), { id: CASE })],
    ['cases', () => send('cases', words, id(50))],
    ['cases', () => send('support/proxy', proxy, id(50))],
    ['inquiries', () => send('contact', inquiry, id(50))],
    ['messages', async () => { ok(`UPDATE cases SET status = 'MATCHED' WHERE id = '${CASE}'`); return send('cases/[id]/messages', { content: 'はい' }, id(50), { id: CASE }) }],
  ]
  for (const [table, call] of calls) {
    await runAfter()
    handedOver = {}
    assert.equal((await call()).status, 200, table)
    assert.equal(handedOver[table], true, table)
  }
})

test('印・送った人・中身・種類のどれかが違えば、別の送信', () => {
  const base = { kind: 'case', submissionId: id(50), actorId: ME, content: words } as const
  const all = [base, { ...base, kind: 'proxy' }, { ...base, submissionId: id(51) }, { ...base, actorId: null }, { ...base, content: { ...words, since: '先月' } }] as Parameters<typeof submissionMaterial>[0][]
  assert.equal(new Set(all.map(submissionMaterial)).size, all.length)
  assert.equal(submissionMaterial({ ...base, content: { ...words } }), submissionMaterial(base))
  assert.equal(parseSubmissionId(id(50).toUpperCase()), id(50).toLowerCase())
  for (const bad of [null, undefined, '', 'x', `${id(50)}0`, 5]) assert.equal(parseSubmissionId(bad), null)
})
