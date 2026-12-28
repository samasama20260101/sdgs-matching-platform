// つないだログインの方法(Google など)が持つアドレスを、いつもログインのアドレスにそろえる。アドレスの変更は、このアプリの方式で始めたものだけを受け付ける
// (migrations/v2_38)。実行: npm run test:units
// 使い捨ての Postgres に、auth の表を Supabase と同じ形・同じ権限(流す人は持ち主でない・RLS あり)で作り、
// Auth(v2.200.0)が流すのと同じ書き込みを、同じ順番で流して確かめる。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkRelogin } from '@/lib/domain/accountEmail'
import { disposablePostgres } from './postgres'

const db = disposablePostgres('identityEmail', 55436, 'auth_admin')
const { skip, sql, ok } = db
const FILE = 'v2_38_identity_email_matches_login.sql'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = id(1)
const quote = (v: string | null) => (v === null ? 'NULL' : `'${v}'`)
const A = 'hanako@example.com'
const B = 'new@example.com'

type Data = Record<string, unknown>
const google = (email: string, more: Data = {}): Data => ({ sub: 'g-1', name: 'Hanako', email, email_verified: true, ...more })
const LINE: Data = { sub: 'l-1', email_verified: false }

const newUser = (email: string | null, user = ME) => `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('${user}', ${quote(email)}, ${email ? 'now()' : 'NULL'});`
// 足した日時は、どれも 30 日前にしておく(書き直しで変わらないことを見るため)
const newIdentity = (provider: string, data: unknown, user = ME) => `INSERT INTO auth.identities (user_id, provider, provider_id, identity_data, last_sign_in_at, created_at, updated_at)
  VALUES ('${user}', '${provider}', '${provider}-${user}', '${JSON.stringify(data)}', now() - interval '30 days', now() - interval '30 days', now() - interval '30 days');`
const setUserEmail = (email: string, user = ME) => `UPDATE auth.users SET email = '${email}', updated_at = now() WHERE id = '${user}';`
const setIdentity = (provider: string, data: unknown) => `UPDATE auth.identities SET identity_data = '${JSON.stringify(data)}', last_sign_in_at = last_sign_in_at, updated_at = now() WHERE user_id = '${ME}' AND provider = '${provider}';`
const clean = () => ok('DELETE FROM auth.users')

const dataOf = (provider: string, user = ME): Data => JSON.parse(ok(`SELECT identity_data FROM auth.identities WHERE user_id = '${user}' AND provider = '${provider}'`))
const emailsOf = (user = ME) => ok(`SELECT string_agg(provider || '=' || coalesce(email, '-'), ' ' ORDER BY provider) FROM auth.identities WHERE user_id = '${user}'`)
const loginEmail = () => ok(`SELECT coalesce(email, '-') FROM auth.users WHERE id = '${ME}'`)
const times = () => ok('SELECT provider, last_sign_in_at, created_at, updated_at FROM auth.identities ORDER BY provider')
// Auth がアドレスの変更を始めるときに書く列
const startChange = (current: string, next: string) => `UPDATE auth.users SET email_change_token_current = '${current}', email_change_token_new = '${next}',
  email_change = '${B}', email_change_sent_at = now(), email_change_confirm_status = 0 WHERE id = '${ME}'`

const OLD = { google: id(11), same: id(12), line: id(13), pending: id(14), normal: id(15), lineGoogle: id(16) }
let oldTimes = ''

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE ROLE auth_admin LOGIN; CREATE ROLE migrator LOGIN BYPASSRLS; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth AUTHORIZATION auth_admin;
    GRANT CREATE ON SCHEMA public TO migrator;
    SET ROLE auth_admin;
    CREATE TYPE auth.one_time_token_type AS ENUM ('confirmation_token', 'reauthentication_token', 'recovery_token', 'email_change_token_new', 'email_change_token_current', 'phone_change_token');
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY, email varchar(255), is_sso_user boolean NOT NULL DEFAULT false, email_confirmed_at timestamptz, phone text UNIQUE,
      confirmation_token varchar(255), recovery_token varchar(255),
      email_change_token_new varchar(255), email_change varchar(255), email_change_sent_at timestamptz,
      email_change_token_current varchar(255) DEFAULT '', email_change_confirm_status smallint DEFAULT 0,
      phone_change text DEFAULT '', phone_change_token varchar(255) DEFAULT '', phone_change_sent_at timestamptz,
      raw_user_meta_data jsonb, last_sign_in_at timestamptz, updated_at timestamptz
    );
    CREATE UNIQUE INDEX users_email_partial_key ON auth.users (email) WHERE (is_sso_user = false);
    CREATE TABLE auth.identities (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id text NOT NULL, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      identity_data jsonb NOT NULL, provider text NOT NULL, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz,
      email text GENERATED ALWAYS AS (lower(identity_data ->> 'email')) STORED, UNIQUE (provider_id, provider)
    );
    CREATE TABLE auth.one_time_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      token_type auth.one_time_token_type NOT NULL, token_hash text NOT NULL
    );
    CREATE TABLE auth.flow_state (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, provider_type text NOT NULL, authentication_method text NOT NULL, code_challenge text);
    ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.one_time_tokens ENABLE ROW LEVEL SECURITY; ALTER TABLE auth.flow_state ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA auth TO migrator;
    GRANT SELECT, INSERT, UPDATE, DELETE, TRIGGER ON ALL TABLES IN SCHEMA auth TO migrator;
  `, 'root')
  db.migrate('v2_32_keep_login_identity.sql', 'migrator')
  // 流す前からある行
  ok(`
    ${newUser(B, OLD.google)} ${newIdentity('email', { sub: 'e', email: B, email_verified: true }, OLD.google)} ${newIdentity('google', google(A), OLD.google)}
    ${newUser('Taro@example.com', OLD.same)} ${newIdentity('google', google('taro@example.com'), OLD.same)}
    ${newUser(null, OLD.line)} ${newIdentity('custom:line', LINE, OLD.line)}
    ${newUser(null, OLD.lineGoogle)} ${newIdentity('custom:line', LINE, OLD.lineGoogle)} ${newIdentity('google', google('jiro@example.com'), OLD.lineGoogle)}
    ${newUser('p@example.com', OLD.pending)} ${newUser('n@example.com', OLD.normal)}
    UPDATE auth.users SET email_change = 'x' || email, email_change_token_current = p || 'c' || id, email_change_token_new = p || 'n' || id, email_change_sent_at = now(), email_change_confirm_status = 1
      FROM (VALUES ('${OLD.pending}'::uuid, 'pkce_'), ('${OLD.normal}', '')) AS v (uid, p) WHERE id = uid;
    INSERT INTO auth.one_time_tokens (user_id, token_type, token_hash)
      SELECT id, t::auth.one_time_token_type, t || id FROM auth.users, unnest(ARRAY['email_change_token_current', 'email_change_token_new', 'recovery_token']) AS t WHERE email_change <> '';
  `)
  oldTimes = times()
  db.migrate(FILE, 'migrator')
})
after(() => {
  if (skip) return
  db.stop()
})

test('流す前からある行をそろえ、2 回流しても同じ結果になる', { skip }, () => {
  const state = () => ok(`SELECT id, identity_data FROM auth.identities ORDER BY id; SELECT * FROM auth.users ORDER BY id; SELECT user_id, token_type FROM auth.one_time_tokens ORDER BY 1, 2;
    SELECT tgname, tgenabled, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1; SELECT proname, prosrc, proacl FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`)
  const first = state()
  assert.equal(emailsOf(OLD.google), `email=${B} google=${B}`)
  assert.deepEqual(dataOf('google', OLD.google), { sub: 'g-1', name: 'Hanako', email: B })
  assert.deepEqual(dataOf('google', OLD.same), google('taro@example.com'))
  assert.deepEqual(dataOf('custom:line', OLD.line), LINE)
  assert.deepEqual(dataOf('google', OLD.lineGoogle), { sub: 'g-1', name: 'Hanako' })
  assert.equal(times(), oldTimes)
  // 途中の変更は、このアプリの方式で始めたものだけが残る。ログインのコードは残る
  assert.equal(ok(`SELECT email_change || email_change_token_current || email_change_token_new || email_change_confirm_status || coalesce(email_change_sent_at::text, '') FROM auth.users WHERE id = '${OLD.pending}'`), '0')
  assert.equal(ok(`SELECT string_agg(token_type::text, ',') FROM auth.one_time_tokens WHERE user_id = '${OLD.pending}'`), 'recovery_token')
  assert.equal(ok(`SELECT email_change || email_change_confirm_status FROM auth.users WHERE id = '${OLD.normal}'`), 'xn@example.com1')
  assert.equal(ok(`SELECT count(*) FROM auth.one_time_tokens WHERE user_id = '${OLD.normal}'`), '3')
  db.migrate(FILE, 'migrator')
  assert.equal(state(), first)
  assert.equal(ok("SELECT count(*) FROM pg_trigger WHERE tgname IN ('match_identity_email', 'match_identities_to_login_email', 'check_email_change_method')"), '4')
  // 画面の鍵(anon・ログインした人)からは呼べない
  assert.equal(ok("SELECT count(*) FROM pg_proc, unnest(ARRAY['anon', 'authenticated']) AS r WHERE pronamespace = 'public'::regnamespace AND has_function_privilege(r, pg_proc.oid, 'EXECUTE')"), '0')
})

test('行を読めない役割では流せない', { skip }, () => {
  ok('CREATE ROLE no_bypass LOGIN; GRANT CREATE ON SCHEMA public TO no_bypass', 'root')
  assert.throws(() => db.migrate(FILE, 'no_bypass'), /BYPASSRLS/)
})

test('ログインのアドレスを変えると、つないである Google のアドレスもそろい、入った日時の記録は変わらない', { skip }, () => {
  clean()
  // Google で登録した人。Auth は、メールの identity を足してから、ログインのアドレスを変える
  ok(`${newUser(A)} ${newIdentity('google', google(A))} ${newIdentity('custom:line', LINE)}`)
  const before = times()
  ok(`BEGIN; ${newIdentity('email', { sub: ME, email: B, email_verified: true })} ${setUserEmail(B)} COMMIT;`)
  assert.equal(emailsOf(), `custom:line=- email=${B} google=${B}`)
  assert.deepEqual(dataOf('google'), { sub: 'g-1', name: 'Hanako', email: B })
  assert.deepEqual(dataOf('custom:line'), LINE)
  assert.equal(ok("SELECT provider, last_sign_in_at, created_at, updated_at FROM auth.identities WHERE provider <> 'email' ORDER BY provider"), before)

  // どの方法で入ったかの判定(checkRelogin)は、変える前と同じ
  const identities = JSON.parse(ok("SELECT json_agg(json_build_object('provider', provider, 'created_at', created_at, 'updated_at', updated_at)) FROM auth.identities"))
  const input = { amr: [{ method: 'oauth', timestamp: Math.floor(Date.now() / 1000) }], phoneConfirmedAt: null, phoneNumberSince: null, supporterPhoneVerifiedAt: null, now: Date.now() }
  assert.equal(checkRelogin({ ...input, identities }).blocker, 'NOT_RELOGIN')

  // もう一度変える
  ok(setUserEmail('third@example.com'))
  assert.equal(dataOf('google').email, 'third@example.com')

  // 前からの Google で入り直す。identity の中身は Google の値で書かれるが、アドレスだけはそろう。入った日時は Auth が書いたまま
  ok(setIdentity('google', google(A, { name: 'Hana' })))
  assert.deepEqual(dataOf('google'), { sub: 'g-1', name: 'Hana', email: 'third@example.com' })
  const after = JSON.parse(ok("SELECT json_agg(json_build_object('provider', provider, 'created_at', created_at, 'updated_at', updated_at)) FROM auth.identities"))
  assert.deepEqual(checkRelogin({ ...input, identities: after }), { method: 'GOOGLE', blocker: null })
})

test('Google での登録と、同じアドレスの Google で入り直すのは、今までどおり', { skip }, () => {
  clean()
  // 新規登録(利用者の行が先、identity があと)
  ok(`BEGIN; ${newUser(A)} ${newIdentity('google', google(A))} COMMIT;`)
  assert.deepEqual(dataOf('google'), google(A))
  // 入り直す・大文字と小文字の違い
  ok(setIdentity('google', google('Hanako@Example.com')))
  assert.deepEqual(dataOf('google'), google('Hanako@Example.com'))
})

test('ログインのアドレスがない人の Google はアドレスを持たず、本人が登録したアドレスにそろう', { skip }, () => {
  // Auth は、アドレスのない identity(LINE)がある人のログインのアドレスを、Google のアドレスにしない(UpdateUserEmailFromIdentities)。
  // ほかの identity がない人も、つないだ Google がアドレスを持たないので同じになる
  for (const [others, blank] of [[newIdentity('custom:line', LINE), 'NULL'], [newIdentity('custom:line', LINE), "''"], ['', 'NULL']]) {
    clean()
    ok(`${newUser(null)} UPDATE auth.users SET email = ${blank}; ${others}`)
    ok(`BEGIN; ${newIdentity('google', google(A))} UPDATE auth.users SET email_confirmed_at = now(); COMMIT;`)
    assert.deepEqual(dataOf('google'), { sub: 'g-1', name: 'Hanako' })
    // 前からの Google で入り直す
    ok(setIdentity('google', google(A)))
    assert.deepEqual(dataOf('google'), { sub: 'g-1', name: 'Hanako' })
    // 本人がアドレスを登録する(Auth は、メールの identity を足してから、ログインのアドレスを書く)
    ok(`BEGIN; ${newIdentity('email', { sub: ME, email: B, email_verified: true })} ${setUserEmail(B)} COMMIT;`)
    assert.equal(emailsOf(), `${others ? 'custom:line=- ' : ''}email=${B} google=-`)
    // 登録したアドレスの元はメールの identity だけなので外せない。Google と LINE は外せる
    assert.match(sql(`DELETE FROM auth.identities WHERE provider = 'email'`), /keep_login_identity: /)
    ok("BEGIN; DELETE FROM auth.identities WHERE provider <> 'email'; ROLLBACK;")
    // 次に Google で入ると、登録したアドレスにそろう
    ok(setIdentity('google', google(A)))
    assert.deepEqual(dataOf('google'), { sub: 'g-1', name: 'Hanako', email: B })
  }
})

test('ログインのアドレスと違うアドレスの Google をつなぐと、アドレスはそろい、同じ人のまま入れる', { skip }, () => {
  clean()
  ok(`${newUser(A)} ${newIdentity('email', { sub: ME, email: A, email_verified: true })} ${newIdentity('google', google('other@example.com'))}`)
  assert.equal(emailsOf(), `email=${A} google=${A}`)
  assert.equal(ok(`SELECT user_id FROM auth.identities WHERE provider = 'google' AND provider_id = 'google-${ME}'`), ME)
  // メールの identity は、Auth が書いたまま(アドレスを変える途中は、利用者の行より先に書かれる)
  ok(setIdentity('email', { sub: ME, email: B, email_verified: true }))
  assert.equal(dataOf('email').email, B)
})

test('identity を外しても、ログインのアドレスと同じアドレスの identity が残る', { skip }, () => {
  clean()
  const remove = (provider: string) => `DELETE FROM auth.identities WHERE user_id = '${ME}' AND provider = '${provider}'`
  // Auth は、外したあとにログインのアドレスと同じアドレスの identity がなければ、ログインのアドレスを書き換える(UpdateUserEmailFromIdentities)
  const kept = () => ok(`SELECT count(*) > 0 FROM auth.identities i JOIN auth.users u ON u.id = i.user_id WHERE u.id = '${ME}' AND i.email = u.email`)
  // Google の側でアドレスが変わった人が LINE を外す。Google は外せない
  ok(`${newUser(A)} ${newIdentity('google', google(A))} ${newIdentity('custom:line', LINE)} ${setIdentity('google', google('renamed@example.com'))}`)
  ok(remove('custom:line'))
  assert.equal(kept(), 't')
  ok(newIdentity('custom:line', LINE))
  assert.match(sql(remove('google')), /keep_login_identity: /)
  clean()
  // メールの人が、違うアドレスの Google を外す
  ok(`${newUser(A)} ${newIdentity('email', { sub: ME, email: A })} ${newIdentity('google', google('other@example.com'))}`)
  ok(remove('google'))
  assert.equal(kept(), 't')
  assert.match(sql(remove('email')), /keep_login_identity: /)
  // そろった Google も、残る 1 つに数える。どちらを先に外しても、もう片方は外せず、ログインのアドレスは変わらない
  for (const [first, last] of [['email', 'google'], ['google', 'email']]) {
    clean()
    ok(`${newUser(A)} ${newIdentity('email', { sub: ME, email: A })} ${newIdentity('google', google('other@example.com'))}`)
    ok(remove(first))
    assert.equal(kept(), 't')
    assert.match(sql(remove(last)), /keep_login_identity: /)
    assert.equal(loginEmail(), A)
  }
  // 退会
  clean()
  assert.equal(ok('SELECT count(*) FROM auth.identities'), '0')
})

test('identity の中身が思わぬ形でも、書き込みを止めない', { skip }, () => {
  clean()
  ok(newUser(A))
  for (const [i, data] of [null, 'text', 1, [], ['email'], {}, { email: null }, { email: '' }].entries()) {
    ok(`${newIdentity(`p${i}`, data)} ${setIdentity(`p${i}`, data)}`)
    assert.deepEqual(dataOf(`p${i}`), data)
  }
  for (const [i, email] of [5, true, { a: 1 }, ['x']].entries()) {
    ok(newIdentity(`q${i}`, { sub: 'x', email }))
    assert.deepEqual(dataOf(`q${i}`), { sub: 'x', email: A })
  }
  // 列が NULL のときは、Auth の表の決まり(NOT NULL)だけが断る
  assert.match(sql(`INSERT INTO auth.identities (user_id, provider, provider_id, identity_data) VALUES ('${ME}', 'z', 'z', NULL)`), /violates not-null constraint/)
  // 利用者がいないときは、外部キーだけが断る
  assert.match(sql(newIdentity('google', google(A), id(99))), /violates foreign key constraint/)
  ok(setUserEmail(B))
  // ログインのアドレスがなくなったとき
  ok(`UPDATE auth.users SET email = NULL WHERE id = '${ME}'`)
  assert.equal(dataOf('q0').email, undefined)
})

test('アドレスの変更は、このアプリの方式だけで始められる', { skip }, () => {
  clean()
  ok(newUser(A))
  for (const [current, next] of [['pkce_c', 'pkce_n'], ['', 'pkce_n'], ['pkce_c', 'n']]) {
    assert.match(sql(startChange(current, next)), /check_email_change_method: /)
  }
  assert.match(sql(`INSERT INTO auth.users (id, email_change_token_new) VALUES ('${id(2)}', 'pkce_n')`), /check_email_change_method: /)
  assert.equal(ok('SELECT coalesce(email_change, \'-\') FROM auth.users'), '-')
  const flow = (method: string) => `INSERT INTO auth.flow_state (user_id, provider_type, authentication_method, code_challenge) VALUES ('${ME}', 'x', '${method}', 'c')`
  assert.match(sql(flow('email_change')), /check_email_change_method: /)
  // LINE・Google のログイン(oauth)と、そのほかの方式は受け付ける
  for (const method of ['oauth', 'magiclink', 'email/signup', 'recovery', 'sso/saml', 'otp']) ok(flow(method))
  // このアプリの方式: 始める → 1 つ目のコード → 確定
  ok(startChange('c', 'n'))
  ok("UPDATE auth.users SET email_change_confirm_status = 1, email_change_token_current = '', email_change_token_new = 'n'")
  ok(`UPDATE auth.users SET email = '${B}', email_change = '', email_change_token_current = '', email_change_token_new = '', email_change_confirm_status = 0`)
  assert.equal(loginEmail(), B)
  // 電話番号の変更・ログインのコード・ログインの記録は、どの方式でも見ない
  ok("UPDATE auth.users SET phone_change = '819000000000', phone_change_token = 'pkce_p', phone_change_sent_at = now()")
  ok("UPDATE auth.users SET confirmation_token = 'pkce_a', recovery_token = 'pkce_b', last_sign_in_at = now(), raw_user_meta_data = '{}'")
  // 前からの値がそのままの行でも、ログインの記録などは止めない
  ok(`ALTER TABLE auth.users DISABLE TRIGGER check_email_change_method; ${startChange('pkce_c', 'pkce_n')}; ALTER TABLE auth.users ENABLE TRIGGER check_email_change_method;`)
  ok('UPDATE auth.users SET last_sign_in_at = now()')
})

test('Auth の更新で、見ている列の形が変わったりなくなったりしても、書き込みを止めない。戻し方の SQL を流したあとも同じ', { skip }, () => {
  const alter = `BEGIN;
    ALTER TABLE auth.users ALTER COLUMN email_change_token_new TYPE text, ALTER COLUMN email TYPE text;
    ALTER TABLE auth.users DROP COLUMN email_change_token_current, DROP COLUMN email_change_token_new;
    ALTER TABLE auth.identities ALTER COLUMN provider TYPE varchar(255), ALTER COLUMN provider_id TYPE varchar(255);
    ALTER TABLE auth.flow_state DROP COLUMN authentication_method;
    INSERT INTO auth.flow_state (provider_type) VALUES ('google');
    UPDATE auth.users SET last_sign_in_at = now();
    ${setUserEmail(B)}
    SELECT string_agg(email, ',') FROM auth.identities;
    ROLLBACK;`
  clean()
  ok(`${newUser(A)} ${newIdentity('google', google(A))}`)
  assert.equal(ok(alter), B)
  const file = readFileSync(join(process.cwd(), 'migrations', FILE), 'utf8')
  const undo = [...file.matchAll(/^--\s+(CREATE OR REPLACE FUNCTION .*)$/gm)].map((m) => m[1])
  assert.equal(undo.length, 3)
  ok(undo.join('\n'), 'migrator')
  assert.equal(ok(alter), A)
  ok(startChange('pkce_c', 'pkce_n'))
  ok(setIdentity('google', google('other@example.com')))
  assert.equal(dataOf('google').email, 'other@example.com')
  // 入れ直すと、また働く
  db.migrate(FILE, 'migrator')
  assert.equal(emailsOf(), `google=${A}`)
  assert.match(sql(startChange('pkce_c', 'pkce_n')), /check_email_change_method: /)
})

test('Google をつなぐのと、ログインのアドレスの変更が重なっても、そろう', { skip }, async () => {
  for (const [first, second] of [[newIdentity('google', google(A)), setUserEmail(B)], [setUserEmail(B), newIdentity('google', google(A))]]) {
    clean()
    ok(newUser(A))
    const running = spawn(db.psql, [...db.args(), '-c', `BEGIN; ${first} SELECT pg_sleep(1); COMMIT;`], { stdio: 'ignore' })
    const done = new Promise((resolve) => running.on('exit', resolve))
    for (let i = 0; i < 50 && ok("SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep'") === '0'; i++) await new Promise((r) => setTimeout(r, 20))
    ok(second)
    assert.equal(await done, 0)
    assert.equal(emailsOf(), `google=${B}`)
  }
})
