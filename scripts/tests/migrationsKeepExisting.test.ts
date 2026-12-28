// 新しい移行(migrations/)が、前からある物の定義と権限を変えていないかを、流す前と後の DB を比べて確かめる。実行: npm run test:units
// FIRST から最新までのすべての移行に当てはまる。変えるつもりで変えた物だけを INTENDED に書く(書いたのに変わっていなくても落ちる)。
// v2_45 が、v2_41 の person_may_support を作り直して service_role の実行権を外し、支え手を選べなくなるところだった(#275)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { disposablePostgres } from './postgres'
import { loadFullSchema } from './fullSchema'
import { undoSteps } from './recruitmentUndo'

const FIRST = 'v2_45_recruitments.sql'
// 移行のファイル名: 変えた物の名前(下の SNAPSHOT の 1 列目)
const INTENDED: Record<string, string[]> = {}

const db = disposablePostgres('migrationsKeepExisting', 55451)
const { skip, ok } = db
before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })

const ROLES = "unnest(ARRAY['anon', 'authenticated', 'service_role']) AS role"
// 名前と、いまの中身。関数・表・列・制約・索引・trigger・ポリシー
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
  UNION ALL SELECT 'constraint ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid) || convalidated::text FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conrelid <> 0 AND contype <> 'n'
  UNION ALL SELECT 'index ' || indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'trigger ' || tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid) || tgenabled::text FROM pg_trigger WHERE NOT tgisinternal
  UNION ALL SELECT 'policy ' || tablename || '.' || policyname, concat_ws(' ', permissive, roles::text, cmd, qual, with_check) FROM pg_policies`
const snapshot = (): Record<string, string> => JSON.parse(ok(`SELECT json_object_agg(name, md5(state)) FROM (${SNAPSHOT}) s`))
const changed = (then: Record<string, string>, now: Record<string, string>) => Object.keys(then).filter((k) => then[k] !== now[k]).sort()

test('新しい移行は、前からある関数・表・列などの定義と権限を変えない。2 回流しても同じ', { skip }, () => {
  loadFullSchema(db, FIRST)
  const files = readdirSync(join(process.cwd(), 'migrations')).filter((f) => f.startsWith('v2_') && f >= FIRST).sort()
  assert.equal(files[0], FIRST)
  for (const file of files) {
    const then = snapshot()
    assert.ok(Object.keys(then).length > 900, '比べる物が読めていない')
    db.migrate(file)
    const now = snapshot()
    assert.deepEqual(changed(then, now), [...(INTENDED[file] ?? [])].sort(), file)
    db.migrate(file)
    assert.deepEqual(snapshot(), now, `${file} の 2 回目`)
    // v2_45 は、冒頭に書いた戻し方で、流す前とまったく同じ形に戻る
    if (file === FIRST) {
      const { triggers, all } = undoSteps()
      ok(`${triggers} ${all}`)
      assert.deepEqual(snapshot(), then, '戻したあと')
      db.migrate(file)
    }
  }
})

test('権限だけ・定義だけの変化も見つける', { skip }, () => {
  const then = snapshot()
  const cases: [string, string][] = [
    ['REVOKE EXECUTE ON FUNCTION person_may_support(users) FROM service_role', 'function person_may_support(users)'],
    ['GRANT EXECUTE ON FUNCTION person_may_support(users) TO anon', 'function person_may_support(users)'],
    ['ALTER FUNCTION withdraw_offer(uuid, uuid, text) SECURITY DEFINER', 'function withdraw_offer(uuid,uuid,text)'],
    ['DROP TRIGGER settle_leads_on_change ON users', 'trigger users.settle_leads_on_change'],
    ['ALTER TABLE offers ALTER COLUMN message DROP NOT NULL', 'column offers.message'],
  ]
  for (const [change, name] of cases) {
    const now = JSON.parse(ok(`BEGIN; ${change}; SELECT json_object_agg(name, md5(state)) FROM (${SNAPSHOT}) s; ROLLBACK`)) as Record<string, string>
    assert.deepEqual(changed(then, now), [name], change)
  }
})
