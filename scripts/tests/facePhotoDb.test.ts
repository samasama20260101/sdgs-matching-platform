// 個人の支え手の顔写真(#178 の 2、migrations/v2_43)。実行: npm run test:units
// 移行の SQL を使い捨ての Postgres に流し、本物の API をつないで確かめる(Storage だけ偽物)
//   1. 顔写真を見られるのは、その相談で本名を見ている人だけ(どの場面・どの立場でも、2 つの範囲が同じ)
//   2. 付帯情報は保存の前に除き、置き場所は返事に出さず、返事は保存させない
//   3. 替えた・外した・退会した・登録をやめた・途中で止まったときに、写真の本体が残らない
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { stubModules, supabaseOn } from './apiOnPostgres'

const db = disposablePostgres('facePhotoDb', 55444)
const { skip, ok, sql } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const HELPER = id(1)
// 相談を出した会社: 担当者・同僚・前にいた人 / 支える側: 一緒に進める個人・団体のメンバー・その団体に前にいた人・関係のない団体の管理の人・関係のない個人 / 運営
const PEOPLE = { 担当者: id(2), 同僚: id(3), 退職した人: id(4), 共同の個人: id(5), 共同の団体: id(6), 共同の団体を抜けた人: id(7), 別の団体の管理者: id(8), 別の個人: id(9), 運営: id(10) }
const COMPANY = id(11), NPO = id(12), OTHER_ORG = id(13)
const CASE = id(21), OTHER_CASE = id(22)
const OFFER = id(31), OFFER_PEER = id(32), OFFER_NPO = id(33), OTHER_OFFER = id(34)
const REAL_NAME = '本名花子'
const BUCKET = 'supporter-face-photos'

let me = HELPER
let consents = { terms: true, supporter: true }
// 偽物の Storage: 置き場所 → 中身
const stored = new Map<string, Uint8Array>()
let storageDown = false
const storage = {
  from: (bucket: string) => ({
    upload: async (path: string, bytes: Uint8Array) => { stored.set(`${bucket}/${path}`, bytes); return { error: null } },
    download: async (path: string) => { const b = stored.get(`${bucket}/${path}`); return b ? { data: new Blob([Buffer.from(b)]), error: null } : { data: null, error: { message: 'not found' } } },
    remove: async (paths: string[]) => { if (storageDown) return { error: { message: 'down' } }; for (const p of paths) stored.delete(`${bucket}/${p}`); return { error: null } },
  }),
}
const base = supabaseOn(db)
// 所属は、団体と利用者を付けた形(PostgREST の埋め込み)で読む
const from = (table: string) => base.from(table === 'organization_memberships' ? 'memberships_joined' : table)
const refuse = (status: number) => ({ response: Response.json({ error: 'x' }, { status }) })
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { ...base, from, storage } },
  '@/lib/api/auth': {
    requireActiveAppUser: async (_: Request, o: { roles?: string[] }) => (me === PEOPLE.運営 && !o.roles?.includes('ADMIN') ? refuse(403) : { appUser: { id: me }, aal: 'aal2', consents }),
    requireAdmin: async () => (me === PEOPLE.運営 ? { appUser: { id: me } } : refuse(403)),
  },
})

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
async function call(path: string, method: string, params: Record<string, string> = {}, body?: FormData): Promise<Response> {
  const route = (await import(join(process.cwd(), 'src/app/api', path, 'route.ts'))) as Record<string, Handler>
  return route[method](new Request('https://example.invalid/api', { method, body }), { params: Promise.resolve(params) })
}
const as = async <T>(user: string, act: () => Promise<T>): Promise<T> => {
  me = user
  try { return await act() } finally { me = HELPER }
}

// 位置情報の入った JPEG(区切りの形だけ)。終わりの印のあとにも、撮影機が足した情報がある
const seg = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data]
const ascii = (s: string) => [...Buffer.from(s, 'latin1')]
const jpeg = (mark = 0) => new Uint8Array([
  0xff, 0xd8, ...seg(0xe1, ascii('Exif\0\0GPS 35.6812N')), ...seg(0xdb, [0, ...Array(64).fill(1)]), ...seg(0xc0, [8, 2, 0, 2, 0, 1, 1, 0x11, 0]),
  ...seg(0xda, [1, 1, 0, 0, 0x3f, 0]), mark, 0xff, 0x00, 0x34, 0xff, 0xd9, ...ascii('GPS trailer'),
])
const post = (bytes = jpeg()) => {
  const form = new FormData()
  form.append('file', new Blob([bytes]), 'photo.jpg')
  return call('support/profile/photo', 'POST', {}, form)
}
const files = () => [...stored.keys()].filter((k) => k.startsWith(`${BUCKET}/`))
const pending = () => ok(`SELECT count(*) FROM pending_file_deletions`)
const cleanUp = async () => ((await import(join(process.cwd(), 'src/lib/server/pendingFiles.ts'))) as { removePendingFiles: () => Promise<number> }).removePendingFiles()

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE ROLE anon LOGIN; CREATE ROLE authenticated LOGIN; CREATE ROLE service_role LOGIN BYPASSRLS;
    CREATE SCHEMA storage; CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE users (id uuid PRIMARY KEY, role text DEFAULT 'PERSON', display_name text DEFAULT 'よびな', locale text DEFAULT 'ja', is_suspended boolean DEFAULT false, withdrawn_at timestamptz, age_years int DEFAULT 40, age_base_date date DEFAULT '2026-12-01');
    CREATE TABLE supporter_profiles (user_id uuid PRIMARY KEY, status text DEFAULT 'ACTIVE', real_name text, phone_verified_at timestamptz, remote_ok boolean, region_country text, region_code text, skill_areas text[]);
    CREATE TABLE organizations (id uuid PRIMARY KEY, name text, org_type text DEFAULT 'NPO', status text DEFAULT 'ACTIVE', vetting_status text DEFAULT 'APPROVED', application jsonb DEFAULT '{"purpose":"SUPPORT"}', remote_ok boolean, photo_path text);
    CREATE TABLE organization_memberships (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, user_id uuid, role text DEFAULT 'MEMBER', status text DEFAULT 'ACTIVE');
    CREATE VIEW memberships_joined AS SELECT m.*, (SELECT to_json(o) FROM organizations o WHERE o.id = m.organization_id) AS organizations FROM organization_memberships m;
    CREATE TABLE coordinator_contracts (organization_id uuid, status text, starts_on date, ends_on date, end_reason text, closed_at timestamptz);
    CREATE TABLE cases (id uuid PRIMARY KEY, display_id text, title text DEFAULT '題', description_free text DEFAULT '本文', status text DEFAULT 'OPEN', visibility text DEFAULT 'LISTED', subject_type text DEFAULT 'COMPANY', subject_organization_id uuid, proxy_organization_id uuid, owner_user_id uuid, assignee_user_id uuid,
      is_sensitive boolean DEFAULT false, is_minor boolean DEFAULT false, consultee_withdrawn_at timestamptz, intake_qna jsonb DEFAULT '{}');
    CREATE TABLE offers (id uuid PRIMARY KEY, case_id uuid, supporter_kind text, supporter_user_id uuid, supporter_organization_id uuid, status text, accepted_order int, message text DEFAULT '', invited_by_offer_id uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid, sender_user_id uuid, sender_organization_id uuid, sender_display_name_snapshot text, sender_organization_name_snapshot text, sender_role_snapshot text, content text DEFAULT '文', message_type text DEFAULT 'USER', original_language text DEFAULT 'ja', created_at timestamptz DEFAULT now());
    CREATE TABLE message_translations (message_id uuid, language text, content text); CREATE TABLE case_referrals (case_id uuid, directory_entry_id uuid, status text, consented_at timestamptz, handled_at timestamptz);
    CREATE TABLE supporter_badges (id uuid, case_id uuid); CREATE TABLE case_addenda (id uuid, case_id uuid, kind text DEFAULT 'ADDENDUM', body text, seq int, created_at timestamptz);
    CREATE TABLE pending_file_deletions (bucket text NOT NULL, path text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (bucket, path));
    CREATE TABLE audit_logs (actor_user_id uuid, organization_id uuid, action text, target_table text, target_id uuid, metadata jsonb)`)
  // 2 回流しても同じ
  db.migrate('v2_43_face_photos.sql')
  db.migrate('v2_43_face_photos.sql')
})
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  me = HELPER
  consents = { terms: true, supporter: true }
  storageDown = false
  const p = PEOPLE
  ok(`TRUNCATE users, supporter_profiles, organizations, organization_memberships, cases, offers, messages, pending_file_deletions, audit_logs;
    INSERT INTO users (id, role) VALUES ${[HELPER, ...Object.values(p)].map((u) => `('${u}', '${u === p.運営 ? 'ADMIN' : 'PERSON'}')`).join(', ')};
    INSERT INTO supporter_profiles (user_id, real_name) VALUES ('${HELPER}', '${REAL_NAME}'), ('${p.共同の個人}', '本名次郎'), ('${p.別の個人}', '本名三郎');
    INSERT INTO organizations (id, name, vetting_status, application) VALUES ('${COMPANY}', '見本商店', 'NOT_APPLIED', '{"purpose":"CONSULT"}'), ('${NPO}', '見本くらしの相談室', 'APPROVED', '{}'), ('${OTHER_ORG}', '別の団体', 'APPROVED', '{}');
    INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${COMPANY}', '${p.担当者}', 'OWNER', 'ACTIVE'), ('${COMPANY}', '${p.同僚}', 'MEMBER', 'ACTIVE'), ('${COMPANY}', '${p.退職した人}', 'MEMBER', 'LEFT'),
      ('${NPO}', '${p.共同の団体}', 'MEMBER', 'ACTIVE'), ('${NPO}', '${p.共同の団体を抜けた人}', 'OWNER', 'LEFT'), ('${OTHER_ORG}', '${p.別の団体の管理者}', 'OWNER', 'ACTIVE');
    INSERT INTO cases (id, subject_organization_id, owner_user_id, assignee_user_id) VALUES ('${CASE}', '${COMPANY}', '${p.担当者}', '${p.担当者}'), ('${OTHER_CASE}', '${OTHER_ORG}', '${p.別の団体の管理者}', '${p.別の団体の管理者}');
    INSERT INTO offers (id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status) VALUES ('${OFFER}', '${CASE}', 'INDIVIDUAL', '${HELPER}', NULL, 'PENDING'),
      ('${OFFER_PEER}', '${CASE}', 'INDIVIDUAL', '${p.共同の個人}', NULL, 'PENDING'), ('${OFFER_NPO}', '${CASE}', 'ORGANIZATION', '${p.共同の団体}', '${NPO}', 'PENDING'), ('${OTHER_OFFER}', '${OTHER_CASE}', 'INDIVIDUAL', '${p.別の個人}', NULL, 'PENDING')`)
  stored.clear()
})

const matched = `UPDATE cases SET status = 'MATCHED' WHERE id = '${CASE}'; UPDATE offers SET status = 'ACCEPTED', accepted_order = right(id::text, 1)::int WHERE case_id = '${CASE}'`
const wrote = `INSERT INTO messages (case_id, sender_user_id, sender_display_name_snapshot, sender_role_snapshot) VALUES ('${CASE}', '${HELPER}', '${REAL_NAME}', 'SUPPORTER')`

// 本人と運営のほかで、顔写真を見られる人。あわせて、本名を見ている人(相談の画面とやりとりの API の返事に、本名が出る人)と同じかを確かめる
async function viewers(): Promise<string[]> {
  const seen: string[] = []
  for (const [who, user] of Object.entries(PEOPLE)) await as(user, async () => {
    const photo = await call('cases/[id]/offers/[offerId]/photo', 'GET', { id: CASE, offerId: OFFER })
    const pages = [await call('cases/[id]', 'GET', { id: CASE }), await call('cases/[id]/messages', 'GET', { id: CASE })]
    const text = (await Promise.all(pages.map((r) => r.text()))).join('\n')
    assert.equal(photo.status === 200, text.includes(REAL_NAME), `${who}: 本名と顔写真の見える範囲が違う`)
    // 顔写真があることも、見られる人の画面にだけ出る。置き場所と利用者の id は、だれにも出さない
    assert.equal(photo.status === 200, text.includes('"facePhoto":true') || text.includes(`"senderPhotoOfferId":"${OFFER}"`), who)
    assert.ok(!text.includes('.jpg') && !text.includes(HELPER), who)
    if (photo.status === 200) seen.push(who)
    else assert.ok([403, 404].includes(photo.status), `${who} ${photo.status}`)
  })
  return seen
}

test('顔写真を見られるのは、その相談で本名を見ている人だけ', { skip }, async () => {
  assert.equal((await post()).status, 200)
  const CONSULTEE = ['担当者', '同僚'], TOGETHER = [...CONSULTEE, '共同の個人', '共同の団体']
  const cases: [string, string, string[]][] = [
    ['申し出が届いた', '', CONSULTEE],
    ['選ばれた(まだ書いていない)', matched, CONSULTEE],
    ['選ばれて、やりとりに書いた', `${matched}; ${wrote}`, TOGETHER],
    ['解決した', `${matched}; ${wrote}; UPDATE cases SET status = 'RESOLVED' WHERE id = '${CASE}'`, TOGETHER],
    ['選ばれないまま、相談が終わった', `${matched}; UPDATE offers SET status = 'PENDING' WHERE id = '${OFFER}'; UPDATE cases SET status = 'RESOLVED' WHERE id = '${CASE}'`, []],
    ['相談者が見送った', `UPDATE offers SET status = 'DECLINED' WHERE id = '${OFFER}'`, []],
    ['選ばれる前に取り下げた', `UPDATE offers SET status = 'WITHDRAWN' WHERE id = '${OFFER}'`, []],
    ['書いたあとに支援をやめた(書いた文と名前は残る)', `${matched}; ${wrote}; UPDATE offers SET status = 'WITHDRAWN' WHERE id = '${OFFER}'`, TOGETHER],
    ['相談者が退会した', `${matched}; ${wrote}; UPDATE cases SET consultee_withdrawn_at = now() WHERE id = '${CASE}'`, []],
    ['申し出たあとに機微になった', `UPDATE cases SET is_sensitive = true WHERE id = '${CASE}'`, []],
    ['申し出たあとに支え手が止められた', `UPDATE users SET is_suspended = true WHERE id = '${HELPER}'`, []],
    ['申し出たあとに支え手の登録が止められた', `UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${HELPER}'`, []],
    ['共同の団体が止められた', `${matched}; ${wrote}; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${NPO}'`, [...CONSULTEE, '共同の個人']],
  ]
  for (const [name, change, expected] of cases) {
    ok(`UPDATE users SET is_suspended = false; UPDATE supporter_profiles SET status = 'ACTIVE'; UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${NPO}'; DELETE FROM messages;
      UPDATE cases SET status = 'OPEN', is_sensitive = false, consultee_withdrawn_at = NULL; UPDATE offers SET status = 'PENDING', accepted_order = NULL; ${change}`)
    assert.deepEqual(await viewers(), expected, name)
  }
})

test('支え手向けの規約への同意がまだの共同の支え手と、番号を差し替えた人には返さない', { skip }, async () => {
  await post()
  ok(`${matched}; ${wrote}`)
  const read = (user: string, caseId: string, offerId: string) => as(user, async () => (await call('cases/[id]/offers/[offerId]/photo', 'GET', { id: caseId, offerId })).status)
  assert.equal(await read(PEOPLE.共同の個人, CASE, OFFER), 200)
  consents = { terms: true, supporter: false }
  assert.equal(await read(PEOPLE.共同の個人, CASE, OFFER), 403)
  consents = { terms: true, supporter: true }
  // 自分が入れる相談の番号と、ほかの相談の申し出の番号を組み合わせる
  ok(`UPDATE supporter_profiles SET photo_path = user_id || '/${id(99)}.jpg' WHERE user_id = '${PEOPLE.別の個人}'`)
  assert.equal(await read(PEOPLE.担当者, CASE, OTHER_OFFER), 404)
  assert.equal(await read(PEOPLE.担当者, OTHER_CASE, OTHER_OFFER), 404)
  assert.equal(await read(PEOPLE.別の団体の管理者, OTHER_CASE, OFFER), 404)
  // 団体の申し出・利用者の id・形の違う番号
  for (const wrong of [OFFER_NPO, HELPER, 'x', `${OFFER}'--`]) assert.equal(await read(PEOPLE.担当者, CASE, wrong), 404, wrong)
})

test('付帯情報を除いて置き、返事は保存させない。写真でないもの・登録のない人・18歳未満の人・止められた人は載せられない', { skip }, async () => {
  assert.equal((await call('support/profile/photo', 'GET')).status, 404)
  const r = await post()
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { ok: true })
  const [bytes] = stored.values()
  assert.ok(!Buffer.from(bytes).includes('GPS'))
  const own = await call('support/profile/photo', 'GET')
  assert.deepEqual([own.status, own.headers.get('cache-control'), own.headers.get('content-type')], [200, 'private, no-store', 'image/jpeg'])
  assert.ok(Buffer.from(await own.arrayBuffer()).equals(Buffer.from(bytes)))
  assert.equal(ok(`SELECT public FROM storage.buckets WHERE id = '${BUCKET}'`), 'f')

  assert.equal((await post(new Uint8Array(ascii('<svg onload=1>')))).status, 400)
  assert.equal((await as(PEOPLE.担当者, () => post())).status, 403)
  consents = { terms: true, supporter: false }
  assert.equal((await post()).status, 403)
  // 外すのは、同意がまだでも、18歳未満になっても、止められてもできる
  ok(`UPDATE users SET age_years = 17 WHERE id = '${HELPER}'; UPDATE supporter_profiles SET status = 'SUSPENDED'`)
  consents = { terms: true, supporter: true }
  assert.equal((await post()).status, 403)
  ok(`UPDATE users SET age_years = 40 WHERE id = '${HELPER}'`)
  assert.equal((await post()).status, 403)
  assert.equal(files().length, 1)
  assert.equal((await call('support/profile/photo', 'DELETE')).status, 200)
  assert.deepEqual([files(), pending()], [[], '0'])
})

test('替える・外す・退会・登録の取りやめで、写真の本体が消える。Storage が落ちていても、あとで消し直す', { skip }, async () => {
  await post(jpeg(1))
  const [first] = files()
  await post(jpeg(2))
  assert.equal(files().length, 1)
  assert.notEqual(files()[0], first)
  assert.equal(pending(), '0')

  // 外したが Storage が落ちている: もう画面には出ず、控えに残り、次の回に消える
  storageDown = true
  assert.equal((await call('support/profile/photo', 'DELETE')).status, 200)
  assert.equal((await call('support/profile/photo', 'GET')).status, 404)
  assert.deepEqual([files().length, pending()], [1, '1'])
  storageDown = false
  assert.equal(await cleanUp(), 1)
  assert.deepEqual([files(), pending()], [[], '0'])

  // 退会(withdraw_person)も登録の取りやめも、登録の行を消す(withdrawalErase.test.ts が見る)
  await post()
  ok(`DELETE FROM supporter_profiles WHERE user_id = '${HELPER}'`)
  assert.equal((await call('support/profile/photo', 'GET')).status, 404)
  assert.equal(await cleanUp(), 1)
  assert.deepEqual([files(), pending()], [[], '0'])
})

test('載せている途中で止まった写真は 1 時間たつと消え、その前には消さない。同時に載せても 1 枚だけ残る', { skip }, async () => {
  stored.set(`${BUCKET}/${HELPER}/${id(98)}.jpg`, jpeg())
  const { reserveFile } = (await import(join(process.cwd(), 'src/lib/server/pendingFiles.ts'))) as { reserveFile: (b: string, p: string) => Promise<boolean> }
  await reserveFile(BUCKET, `${HELPER}/${id(98)}.jpg`)
  assert.equal(await cleanUp(), 0)
  ok(`UPDATE pending_file_deletions SET delete_after = delete_after - interval '61 minutes'`)
  assert.equal(await cleanUp(), 1)
  assert.deepEqual(files(), [])

  const results = await Promise.all([post(jpeg(3)), post(jpeg(4)), post(jpeg(5))])
  assert.ok(results.every((r) => [200, 409].includes(r.status)))
  assert.deepEqual([files().length, pending()], [1, '0'])
  assert.equal(`${BUCKET}/${ok(`SELECT photo_path FROM supporter_profiles WHERE user_id = '${HELPER}'`)}`, files()[0])
})

test('運営だけが、ほかの人の写真を見て外せる。見たことも外したことも記録に残る', { skip }, async () => {
  await post()
  const admin = (user: string, method: string) => as(user, async () => (await call('admin/supporters/[userId]/photo', method, { userId: HELPER })).status)
  for (const [who, user] of Object.entries(PEOPLE)) if (who !== '運営') for (const method of ['GET', 'DELETE']) assert.equal(await admin(user, method), 403, who)
  assert.equal(await admin(PEOPLE.運営, 'GET'), 200)
  assert.equal(await admin(PEOPLE.運営, 'DELETE'), 200)
  assert.deepEqual(files(), [])
  assert.equal(ok(`SELECT string_agg(action || ' ' || target_id, ',' ORDER BY action) FROM audit_logs WHERE actor_user_id = '${PEOPLE.運営}'`), `admin.supporter_photo_remove ${HELPER},admin.supporter_photo_view ${HELPER}`)
  assert.equal(await admin(PEOPLE.運営, 'GET'), 404)
})

test('置き場所は本人の id のものだけ。アプリの外の役割は、置き場所も控えも読めない', { skip }, async () => {
  assert.match(sql(`UPDATE supporter_profiles SET photo_path = '${id(5)}/${id(99)}.jpg' WHERE user_id = '${HELPER}'`), /supporter_profiles_photo_path_format/)
  for (const role of ['anon', 'authenticated']) assert.match(sql('SELECT queue_face_photo_deletion()', role), /permission denied|can only be called as trigger/, role)
})
