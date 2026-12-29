// 社会貢献の記録の公開(migrations/v2_40、/api/me/record、/records/<番号>)。実行: npm run test:units
// 移行の SQL を使い捨ての Postgres に流し、本物の API と公開ページをつないで確かめる
//   1. 公開するまで何も出ない・いつでも止められる・退会などで止まる・止めたページと無いページは同じ
//   2. 公開ページの HTML・API の応答・URL に、本人・団体・相談・日付・載せない指標が出ない
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { disposablePostgres } from './postgres'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'

const db = disposablePostgres('recordPublicationDb', 55438)
const { skip, ok, sql } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1), OTHER = id(2), ORG = id(11)
const CASES = [id(21), id(22), id(23), id(24)]

let me = ME
let consent = { terms: true, supporter: true }
let faces: { organizations: unknown[]; individual: unknown } = { organizations: [], individual: { status: 'ACTIVE' } }
let oldEnough = true
class NotFound extends Error {}
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
const words = async (o: { namespace: string }) => (key: string, values: Record<string, unknown> = {}) => `${o.namespace}.${key}${Object.keys(values).length ? JSON.stringify(values) : ''}`
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': {
    requireActiveAppUser: async (_: Request, o: { allowOutdatedConsent?: boolean }) => (consent.terms || o.allowOutdatedConsent ? { appUser: { id: me }, aal: 'aal1', consents: consent } : { response: Response.json({ code: 'TERMS_CONSENT_REQUIRED' }, { status: 403 }) }),
  },
  '@/lib/faces': { loadFaces: async () => faces, canSupportNow: async () => oldEnough },
  '@/lib/server/caseAccess': {}, '@/lib/server/supportCases': {},
  'next-intl/server': { getTranslations: words },
  'next/navigation': { notFound: () => { throw new NotFound() } },
  '@/components/app/AppShell': { AppHeader: box }, '@/components/app/Footer': { Footer: box },
  '@/components/app/ui': { Disclosure: box, Heading: box, Lead: box, Rows: box, Screen: box, SectionLabel: box },
  '@/components/support/record/PublicGlobe': { PublicGlobe: (props: object) => createElement('i', null, JSON.stringify(props)) },
})

type Page = { default: (p: { params: Promise<{ locale: string; token: string }> }) => Promise<ReactElement>; generateMetadata: (p: { params: Promise<{ locale: string; token: string }> }) => Promise<unknown> }
const page = async () => (await import(join(process.cwd(), 'src/app/[locale]/records/[token]/page.tsx'))) as Page
// 公開ページの HTML。見つからないときは null
async function html(token: string): Promise<string | null> {
  try {
    return renderToStaticMarkup(await (await page()).default({ params: Promise.resolve({ locale: 'ja', token }) }))
  } catch (e) {
    if (e instanceof NotFound) return null
    throw e
  }
}
const state = async () => (await callApi('me/record', 'GET')).body as { hasRecord: boolean; token: string | null }
const publish = () => callApi('me/record/publication', 'PUT')
const stop = () => callApi('me/record/publication', 'DELETE')
async function published(): Promise<string> {
  const r = await publish()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.token as string
}

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE ROLE anon LOGIN; CREATE ROLE authenticated LOGIN; CREATE ROLE service_role LOGIN BYPASSRLS;
    CREATE TABLE users (id uuid PRIMARY KEY, role text DEFAULT 'PERSON', display_name text, real_name text, is_suspended boolean DEFAULT false, withdrawn_at timestamptz, age_years integer DEFAULT 40, age_base_date date DEFAULT '2026-12-01');
    CREATE TABLE organizations (id uuid PRIMARY KEY, name text);
    CREATE TABLE cases (id uuid PRIMARY KEY, is_sensitive boolean DEFAULT false, is_minor boolean DEFAULT false, consultee_withdrawn_at timestamptz);
    CREATE TABLE contributions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, case_id uuid, organization_id uuid, kind text, recruitment_application_id uuid, indicator_codes text[] DEFAULT '{}', created_at timestamptz DEFAULT now())`)
  // 2 回流しても同じ
  db.migrate('v2_40_record_publications.sql')
  db.migrate('v2_40_record_publications.sql')
})
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  me = ME
  consent = { terms: true, supporter: true }
  faces = { organizations: [], individual: { status: 'ACTIVE' } }
  oldEnough = true
  ok(`TRUNCATE users, organizations, cases, contributions, record_publications;
    INSERT INTO users (id, display_name, real_name) VALUES ('${ME}', 'よびなはなこ', '本名花子'), ('${OTHER}', 'べつのひと', '別野人');
    INSERT INTO organizations VALUES ('${ORG}', '見本くらしの相談室');
    INSERT INTO cases VALUES ('${CASES[0]}', false, false), ('${CASES[1]}', true, false), ('${CASES[2]}', false, true), ('${CASES[3]}', false, false);
    INSERT INTO contributions (user_id, case_id, organization_id, kind, indicator_codes, created_at) VALUES
      ('${ME}', '${CASES[0]}', '${ORG}', 'RESOLVED', '{4.4.1,11.7.2}', '2026-10-09T03:00:00Z'),
      ('${ME}', '${CASES[0]}', '${ORG}', 'THANKS', '{}', '2026-10-10T03:00:00Z'),
      ('${ME}', '${CASES[1]}', '${ORG}', 'RESOLVED', '{6.1.1}', '2026-11-20T03:00:00Z'),
      ('${ME}', '${CASES[2]}', NULL, 'RESOLVED', '{7.1.1}', '2026-12-18T03:00:00Z'),
      ('${ME}', '${CASES[3]}', NULL, 'RESOLVED', '{16.2.1,1.1.1}', '2026-12-19T03:00:00Z')`)
})

test('公開するまで、番号もページもない。公開すると見られ、止めるとすぐ見られなくなり、もう一度公開すると別の URL になる', { skip }, async () => {
  assert.deepEqual(await state(), { hasRecord: true, token: null })
  assert.equal(ok('SELECT count(*) FROM record_publications'), '0')
  const token = await published()
  assert.match(token, /^[A-Za-z0-9_-]{22}$/)
  assert.equal((await state()).token, token)
  // 続けて押しても、同時に押しても、同じ URL
  assert.deepEqual(await Promise.all([published(), published()]), [token, token])
  assert.ok(await html(token))
  assert.equal((await stop()).status, 200)
  assert.equal(await html(token), null)
  assert.deepEqual(await state(), { hasRecord: true, token: null })
  // 公開していないときに止めても、エラーにしない
  assert.equal((await stop()).status, 200)
  const next = await published()
  assert.notEqual(next, token)
  assert.equal(await html(token), null)
})

test('公開ページと API と URL に、本人・団体・相談・日付・載せない指標が出ない', { skip }, async () => {
  const token = await published()
  const { findPublishedRecord } = (await import(join(process.cwd(), 'src/lib/server/recordPublications.ts'))) as { findPublishedRecord: (t: string) => Promise<unknown> }
  // 渡すのは 4 つの項目だけ。伏せる相談(機微・18歳未満)と命や暴力などの指標は、件数だけに入る
  assert.deepEqual(await findPublishedRecord(token), { resolvedCases: 4, thanks: 1, helped: 0, indicators: [{ code: '4.4.1', count: 1 }] })
  const text = (await html(token))!
  const meta = JSON.stringify(await (await page()).generateMetadata({ params: Promise.resolve({ locale: 'ja', token }) }))
  assert.match(text, /4_4_1/)
  // 地球に渡すのは件数だけ
  assert.match(text, /<i>\{&quot;count&quot;:4\}<\/i>/)
  assert.match(meta, /"index":false/)
  const api = JSON.stringify([await publish(), await state()])
  const secrets = [ME, ORG, ...CASES, 'よびな', '本名', '見本くらし', '2026', '10月', '16.2.1', '16_2_1', '1.1.1', '1_1_1', '11.7.2', '11_7_2', '6.1.1', '6_1_1', '7.1.1', '7_1_1']
  for (const s of secrets) for (const [where, body] of Object.entries({ text, meta, api, token })) assert.ok(!body.includes(s), `${where} に ${s}`)
  // 公開ページは、本人が見ても、ほかの人が見ても同じ
  me = OTHER
  assert.equal(await html(token), text)
})

test('手伝いだけの人も公開できる。公開ページには回数だけが出て、団体も日付も出ない。取り消すと、公開したページも見られなくなる', { skip }, async () => {
  ok(`DELETE FROM contributions; INSERT INTO contributions (user_id, kind, recruitment_application_id, created_at) VALUES ('${ME}', 'HELPED', '${id(31)}', '2026-12-20T03:00:00Z'), ('${ME}', 'HELPED', '${id(32)}', '2026-12-21T03:00:00Z'), ('${OTHER}', 'HELPED', '${id(33)}', now())`)
  const token = await published()
  const text = (await html(token))!
  assert.match(text, /support\.record\.times\{&quot;count&quot;:2\}/)
  for (const s of [ME, id(31), id(32), '2026', '見本くらし', 'support.record.resolved', 'support.record.howCounted']) assert.ok(!text.includes(s), s)
  ok(`INSERT INTO contributions (user_id, kind, recruitment_application_id) VALUES ('${ME}', 'CORRECTION', '${id(31)}'), ('${ME}', 'CORRECTION', '${id(32)}')`)
  assert.equal(await html(token), null)
  assert.equal((await state()).hasRecord, false)
  assert.equal((await publish()).status, 409)
})

test('退会・利用の停止・18歳未満への変更で公開が止まり、元に戻しても前の URL は生き返らない', { skip }, async () => {
  for (const [stopping, back] of [["is_suspended = true", "is_suspended = false"], ["age_years = 17", "age_years = 40"], ["withdrawn_at = now()", "withdrawn_at = NULL"]]) {
    const token = await published()
    ok(`UPDATE users SET display_name = 'かえた' WHERE id = '${ME}'; UPDATE users SET ${stopping} WHERE id = '${OTHER}'`)
    assert.ok(await html(token), 'ほかの変更では止まらない')
    ok(`UPDATE users SET ${stopping} WHERE id = '${ME}'`)
    assert.equal(ok('SELECT count(*) FROM record_publications'), '0', stopping)
    assert.equal(await html(token), null, stopping)
    if (stopping.startsWith('withdrawn')) {
      assert.equal((await publish()).status, 500)
      assert.equal(ok('SELECT count(*) FROM record_publications'), '0')
    }
    ok(`UPDATE users SET ${back} WHERE id IN ('${ME}', '${OTHER}')`)
    assert.equal(await html(token), null)
  }
  // 行を消し損ねても、ページは出さない
  for (const change of ["is_suspended = true", "age_years = 17", "withdrawn_at = now()", "role = 'ADMIN'"]) {
    const token = await published()
    ok(`ALTER TABLE users DISABLE TRIGGER close_record_publication; UPDATE users SET ${change} WHERE id = '${ME}'; ALTER TABLE users ENABLE TRIGGER close_record_publication`)
    assert.equal(ok('SELECT count(*) FROM record_publications'), '1')
    assert.equal(await html(token), null, change)
    ok(`UPDATE users SET is_suspended = false, age_years = 40, withdrawn_at = NULL, role = 'PERSON'; DELETE FROM record_publications`)
  }
})

test('公開する操作と利用の停止が重なっても、行が残らない(止めるのを解いたあとに、勝手に公開されない)', { skip }, async () => {
  const count = () => ok('SELECT count(*) FROM record_publications')
  // 1 秒待ってから確定する処理を、別の接続で流す
  const slow = (text: string) => promisify(execFile)(db.psql, [...db.args(), '-c', `BEGIN; ${text}; SELECT pg_sleep(1); COMMIT`])
  for (const change of ['is_suspended = true', 'age_years = 17', 'withdrawn_at = now()']) {
    // 停止が先に始まり、確定する前に公開する
    const stopping = slow(`UPDATE users SET ${change} WHERE id = '${ME}'`)
    await wait(300)
    assert.equal((await publish()).status, 500, change)
    await stopping
    assert.equal(count(), '0', change)
    ok("UPDATE users SET is_suspended = false, age_years = 40, withdrawn_at = NULL")
    // 公開が先に始まり、確定する前に停止する
    const publishing = slow(`INSERT INTO record_publications (user_id, token) VALUES ('${ME}', '${'C'.repeat(22)}')`)
    await wait(300)
    ok(`UPDATE users SET ${change} WHERE id = '${ME}'`)
    await publishing
    assert.equal(count(), '0', change)
    ok("UPDATE users SET is_suspended = false, age_years = 40, withdrawn_at = NULL")
  }
  // 17歳で登録して、今は18歳以上の人は、公開でき、ほかの変更で止まらない
  ok(`UPDATE users SET age_years = 17, age_base_date = current_date - 800 WHERE id = '${ME}'`)
  const token = await published()
  ok(`UPDATE users SET age_years = 17 WHERE id = '${ME}'`)
  assert.ok(await html(token))
})

test('公開には同意・18歳以上・記録が要り、止めるのはどれがなくてもできる', { skip }, async () => {
  const token = await published()
  const cannot = async (status: number) => {
    ok('DELETE FROM record_publications')
    assert.equal((await publish()).status, status)
    ok(`INSERT INTO record_publications (user_id, token) VALUES ('${ME}', '${token}')`)
    assert.equal((await state()).token, token)
    assert.equal((await stop()).status, 200)
    assert.equal(await html(token), null)
  }
  consent = { terms: false, supporter: false }
  await cannot(403)
  consent = { terms: true, supporter: false }
  await cannot(403)
  consent = { terms: true, supporter: true }
  oldEnough = false
  await cannot(403)
  oldEnough = true
  // 団体を抜けて立場がなくなった人は、支え手の規約に同意し直さなくても公開できる
  faces = { organizations: [], individual: null }
  consent = { terms: true, supporter: false }
  assert.equal((await publish()).status, 200)
  ok(`DELETE FROM contributions WHERE kind = 'RESOLVED'`)
  await cannot(409)
  // ほかの人の公開は止められない
  ok(`INSERT INTO record_publications (user_id, token) VALUES ('${ME}', '${token}')`)
  me = OTHER
  await stop()
  assert.equal(ok('SELECT count(*) FROM record_publications'), '1')
})

test('無い番号・形の違う番号も、止めた番号と同じ「見つかりません」', { skip }, async () => {
  for (const token of ['A'.repeat(22), 'short', ME, "' OR 1=1 --", `${'A'.repeat(22)}\n`]) assert.equal(await html(token), null, token)
})

test('表に触れるのは service_role だけ。アプリの外の役割が利用者を変えても、公開は止まる', { skip }, async () => {
  const token = await published()
  for (const role of ['anon', 'authenticated']) for (const q of ['SELECT * FROM record_publications', 'DELETE FROM record_publications', `INSERT INTO record_publications (user_id, token) VALUES ('${OTHER}', '${'B'.repeat(22)}')`]) assert.match(sql(q, role), /permission denied/, role)
  assert.equal(ok('SELECT token FROM record_publications', 'service_role'), token)
  assert.match(sql(`UPDATE record_publications SET token = '${'B'.repeat(22)}'`, 'service_role'), /permission denied/)
  ok('GRANT SELECT, UPDATE ON users TO authenticated')
  ok(`UPDATE users SET age_years = 17 WHERE id = '${ME}'`, 'authenticated')
  assert.equal(await html(token), null)
})
