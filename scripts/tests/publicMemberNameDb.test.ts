// 支援団体の公開ページに載せるメンバーの名前(migrations/v2_44)。実行: npm run test:units
// 移行の SQL を使い捨ての Postgres に流し、本物の API をつないで確かめる
//   1. 載せる・変えるのは本人だけ。管理の人と運営は、消すことだけができる
//   2. 脱退・退会・団体が公開から外れたら保存した名前も消え、利用の停止では出なくなる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'

const db = disposablePostgres('publicMemberNameDb', 55445)
const { skip, ok, sql } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWNER = id(1), MEMBER = id(2), OUTSIDER = id(3), LEFT = id(4), ADMIN = id(5)
const ORG = id(11), OTHER = id(12)
const OF = { owner: id(21), member: id(22), left: id(23), outsider: id(24) }
const NAME = '公開 花子'

let me = MEMBER
let consent = true
const base = supabaseOn(db)
const from = (table: string) => base.from(table === 'organization_memberships' ? 'memberships_joined' : table)
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { ...base, from } },
  '@/lib/api/auth': {
    requireActiveAppUser: async () => ({ appUser: { id: me }, aal: 'aal2', consents: { terms: true, supporter: consent } }),
    requireAdmin: async () => (me === ADMIN ? { appUser: { id: me } } : { response: Response.json({ error: 'x' }, { status: 403 }) }),
  },
})

const put = (name: unknown, org = ORG) => callApi('support/orgs/[id]/public-name', 'PUT', { params: { id: org }, json: { name } })
const remove = (org = ORG) => callApi('support/orgs/[id]/public-name', 'DELETE', { params: { id: org } })
const as = async <T>(user: string, act: () => Promise<T>): Promise<T> => {
  const before = me
  me = user
  try { return await act() } finally { me = before }
}
// だれでも見られるページに出る名前。ページがなければ null
async function shown(org = ORG): Promise<string[] | null> {
  const { findPublicSupporter, publicMemberNames } = (await import(join(process.cwd(), 'src/lib/server/publicSupporters.ts'))) as typeof import('../../src/lib/server/publicSupporters')
  if (!(await findPublicSupporter(org))) return null
  return ((await publicMemberNames([org])).get(org) ?? []).map((m) => m.name)
}
const saved = (membership = OF.member) => ok(`SELECT coalesce(public_name, '-') FROM organization_memberships WHERE id = '${membership}'`)

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE ROLE anon LOGIN; CREATE ROLE authenticated LOGIN; CREATE ROLE service_role LOGIN BYPASSRLS;
    CREATE TABLE users (id uuid PRIMARY KEY, role text DEFAULT 'PERSON', display_name text, real_name text, is_suspended boolean DEFAULT false, withdrawn_at timestamptz, age_years int DEFAULT 40, age_base_date date DEFAULT '2026-12-01');
    CREATE TABLE organizations (id uuid PRIMARY KEY, name text, org_type text DEFAULT 'NPO', bio text, photo_path text, social_links jsonb, created_at timestamptz DEFAULT now(), application jsonb DEFAULT '{"purpose":"SUPPORT"}', prefecture text, region_country text, vetting_status text DEFAULT 'APPROVED', status text DEFAULT 'ACTIVE', issue_areas text[]);
    CREATE TABLE organization_memberships (id uuid PRIMARY KEY, organization_id uuid, user_id uuid, role text DEFAULT 'MEMBER', status text DEFAULT 'ACTIVE', joined_at timestamptz DEFAULT now(), left_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE TABLE supporter_service_areas (organization_id uuid, region_code text, is_nationwide boolean, country text); CREATE TABLE regions (code text, name_local text, name_en text);
    CREATE FUNCTION public_supporter_counts(p_org_ids uuid[]) RETURNS json LANGUAGE sql AS $$ SELECT '[]'::json $$;
    CREATE TABLE audit_logs (actor_user_id uuid, organization_id uuid, action text, target_table text, target_id uuid, metadata jsonb)`)
  // 2 回流しても同じ
  db.migrate('v2_44_public_member_names.sql')
  db.migrate('v2_44_public_member_names.sql')
  ok(`CREATE VIEW memberships_joined AS SELECT m.*, (SELECT to_json(u) FROM users u WHERE u.id = m.user_id) AS users FROM organization_memberships m`)
})
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  me = MEMBER
  consent = true
  ok(`TRUNCATE users, organizations, organization_memberships, audit_logs;
    INSERT INTO users (id, display_name, real_name, role) VALUES ('${OWNER}', 'おーなー', '本名一郎', 'PERSON'), ('${MEMBER}', 'よびなはなこ', '本名花子', 'PERSON'), ('${OUTSIDER}', 'そと', '本名外子', 'PERSON'), ('${LEFT}', 'まえ', '本名前子', 'PERSON'), ('${ADMIN}', 'うんえい', NULL, 'ADMIN');
    INSERT INTO organizations (id, name) VALUES ('${ORG}', '見本くらしの相談室'), ('${OTHER}', '別の団体');
    INSERT INTO organization_memberships (id, organization_id, user_id, role, status, joined_at) VALUES ('${OF.owner}', '${ORG}', '${OWNER}', 'OWNER', 'ACTIVE', '2026-01-01'), ('${OF.member}', '${ORG}', '${MEMBER}', 'MEMBER', 'ACTIVE', '2026-02-01'),
      ('${OF.left}', '${ORG}', '${LEFT}', 'MEMBER', 'LEFT', '2026-01-15'), ('${OF.outsider}', '${OTHER}', '${OUTSIDER}', 'OWNER', 'ACTIVE', '2026-01-01')`)
})

test('はじめは何も載らない。本人が入れた名前だけが出て、変える・外すができる', { skip }, async () => {
  assert.deepEqual(await shown(), [])
  assert.deepEqual(await put('  公開　花子 '), { status: 200, body: { ok: true, name: NAME } })
  assert.deepEqual(await shown(), [NAME])
  assert.equal((await put('花子')).status, 200)
  assert.deepEqual(await shown(), ['花子'])
  assert.equal((await as(OWNER, () => put('代表 一郎'))).status, 200)
  assert.deepEqual(await shown(), ['代表 一郎', '花子'])
  assert.equal((await remove()).status, 200)
  assert.deepEqual([await shown(), saved()], [['代表 一郎'], '-'])
  // 記録に、名前そのものは残さない
  assert.doesNotMatch(ok(`SELECT json_agg(a) FROM audit_logs a`), /花子|一郎/)
})

test('使えない名前・メンバーでない人・同意のない人・18歳未満の人は載せられない', { skip }, async () => {
  for (const [name, code] of [['', 'NAME_EMPTY'], ['あ'.repeat(41), 'NAME_LENGTH'], ['あ'.repeat(500), 'NAME_LENGTH'], ['花\n子', 'NAME_CHARACTERS'], ['example.com', 'NAME_URL'], [null, 'NAME_LENGTH']]) {
    const r = await put(name)
    assert.deepEqual([r.status, r.body.code], [400, code])
  }
  for (const user of [OUTSIDER, LEFT]) assert.equal((await as(user, () => put(NAME))).status, 404)
  assert.equal((await put(NAME, OTHER)).status, 404)
  consent = false
  assert.equal((await put(NAME)).status, 403)
  consent = true
  ok(`UPDATE users SET age_years = 17 WHERE id = '${MEMBER}'`)
  assert.equal((await put(NAME)).status, 403)
  assert.deepEqual(await shown(), [])
  // DB でも、長さ・制御文字・URL・前後の空白を断る
  for (const bad of ["repeat('あ', 41)", "E'花\\n子'", "'https://x'", "' 花子'", "''"]) assert.match(sql(`UPDATE organization_memberships SET public_name = ${bad} WHERE id = '${OF.member}'`), /public_name_format/, bad)
})

test('団体の管理の人は、ほかの人の名前を消せるが、載せられない。別の団体の管理の人と一般のメンバーは消せない', { skip }, async () => {
  await put(NAME)
  const patch = (org: string, membershipId: string, json: unknown) => callApi('support/orgs/[id]/members/[membershipId]', 'PATCH', { params: { id: org, membershipId }, json })
  assert.equal((await as(OUTSIDER, () => patch(ORG, OF.member, { removePublicName: true }))).status, 403)
  assert.equal((await as(OUTSIDER, () => patch(OTHER, OF.member, { removePublicName: true }))).status, 404)
  assert.equal((await patch(ORG, OF.owner, { removePublicName: true })).status, 403)
  assert.deepEqual(await shown(), [NAME])
  for (const json of [{ publicName: '勝手な名前' }, { public_name: '勝手な名前' }, { removePublicName: '勝手な名前' }]) assert.equal((await as(OWNER, () => patch(ORG, OF.member, json))).status, 400)
  assert.equal((await as(OWNER, () => patch(ORG, OF.member, { role: 'MEMBER', public_name: '勝手な名前' }))).status, 200)
  assert.equal(saved(), NAME)
  assert.equal((await as(OWNER, () => patch(ORG, OF.member, { removePublicName: true }))).status, 200)
  assert.equal(saved(), '-')
})

test('運営だけが、どの団体の名前も消せる', { skip }, async () => {
  await put(NAME)
  const del = (org: string) => callApi('admin/orgs/[id]/public-names/[membershipId]', 'DELETE', { params: { id: org, membershipId: OF.member } })
  assert.equal((await as(OWNER, () => del(ORG))).status, 403)
  await as(ADMIN, () => del(OTHER))
  assert.equal(saved(), NAME)
  assert.equal((await as(ADMIN, () => del(ORG))).status, 200)
  assert.equal(saved(), '-')
  assert.equal(ok(`SELECT string_agg(action, ',') FROM audit_logs WHERE actor_user_id = '${ADMIN}'`), 'admin.public_name_remove')
})

test('団体を離れたら消え、戻っても載らない。利用の停止では、出なくなるだけで、解ければまた出る', { skip }, async () => {
  await put(NAME)
  for (const [stop, resume] of [
    [`UPDATE users SET is_suspended = true WHERE id = '${MEMBER}'`, `UPDATE users SET is_suspended = false WHERE id = '${MEMBER}'`],
    [`UPDATE organization_memberships SET status = 'SUSPENDED' WHERE id = '${OF.member}'`, `UPDATE organization_memberships SET status = 'ACTIVE' WHERE id = '${OF.member}'`],
    [`UPDATE users SET age_years = 17 WHERE id = '${MEMBER}'`, `UPDATE users SET age_years = 40 WHERE id = '${MEMBER}'`],
  ]) {
    ok(stop)
    assert.deepEqual([await shown(), saved()], [[], NAME], stop)
    ok(resume)
    assert.deepEqual(await shown(), [NAME], resume)
  }
  // 退会(withdraw_person)も、所属を LEFT にする
  ok(`UPDATE organization_memberships SET status = 'LEFT', left_at = now() WHERE id = '${OF.member}'`)
  assert.deepEqual([await shown(), saved()], [[], '-'])
  ok(`UPDATE organization_memberships SET status = 'ACTIVE', left_at = NULL WHERE id = '${OF.member}'`)
  assert.deepEqual(await shown(), [])
})

test('団体が公開から外れたら、メンバーの名前がすべて消え、載せ直せない。もう一度承認しても、勝手に載らない', { skip }, async () => {
  for (const change of ["vetting_status = 'SUSPENDED'", "vetting_status = 'REJECTED'", "status = 'SUSPENDED'", "status = 'ARCHIVED'", `application = '{"purpose":"CONSULT"}'`]) {
    await put(NAME)
    await as(OWNER, () => put('代表 一郎'))
    ok(`UPDATE organizations SET ${change} WHERE id = '${ORG}'`)
    assert.deepEqual([await shown(), saved(), saved(OF.owner)], [null, '-', '-'], change)
    const refused = await put(NAME)
    assert.deepEqual([refused.status, refused.body.code], [409, 'NOT_LISTED'], change)
    assert.equal((await remove()).status, 200)
    ok(`UPDATE organizations SET vetting_status = 'APPROVED', status = 'ACTIVE', application = '{}' WHERE id = '${ORG}'`)
    assert.deepEqual(await shown(), [], change)
  }
  // 紹介文など、公開に関わらない変更では消えない。同じ状態のまま承認し直しても消えない
  await put(NAME)
  ok(`UPDATE organizations SET bio = '紹介', vetting_status = 'APPROVED' WHERE id = '${ORG}'`)
  assert.deepEqual(await shown(), [NAME])
})

test('公開の一覧に載るかの決まりは、アプリと DB で同じ', { skip }, async () => {
  const { isListedSupporter } = await import('../../src/lib/domain/publicSupporter')
  for (const status of ['ACTIVE', 'SUSPENDED', 'ARCHIVED']) for (const vetting_status of ['APPROVED', 'PENDING', 'REJECTED', 'SUSPENDED', 'NOT_APPLIED']) for (const application of [null, {}, { purpose: 'SUPPORT' }, { purpose: 'CONSULT' }]) {
    ok(`UPDATE organizations SET status = '${status}', vetting_status = '${vetting_status}', application = ${application ? `'${JSON.stringify(application)}'` : 'NULL'} WHERE id = '${ORG}'`)
    assert.equal(ok(`SELECT is_listed_supporter(o) FROM organizations o WHERE id = '${ORG}'`) === 't', isListedSupporter({ status, vetting_status, application }), `${status} ${vetting_status} ${JSON.stringify(application)}`)
  }
})

test('アプリの外の役割は、関数を呼べない', { skip }, () => {
  for (const role of ['anon', 'authenticated']) assert.match(sql(`SELECT set_public_member_name('${ORG}', '${MEMBER}', 'x')`, role), /permission denied/, role)
})
