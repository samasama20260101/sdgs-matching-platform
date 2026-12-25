// ログインのアドレスの元になっている identity は、利用者が残っている間は外せない(migrations/v2_32、#241)。実行: npm run test:units
// 使い捨ての Postgres を立て、auth.users・auth.identities を Supabase と同じ形(email は identity_data から作る列・ON DELETE CASCADE)と
// 同じ権限(流す人は auth の持ち主でなく、TRIGGER だけを持つ)で作って確かめる。
// Postgres は手元(Homebrew)と CI(ubuntu の像に入っている)のものを使う。CI で見つからなければ落とす
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

function postgresBin(): string | null {
  const list = (dir: string, suffix: string) => (existsSync(dir) ? readdirSync(dir).sort().reverse().map((d) => join(dir, d, suffix)) : [])
  const dirs = [...list('/usr/lib/postgresql', 'bin'), ...list('/opt/homebrew/opt', 'bin').filter((d) => d.includes('/postgresql@')), ...(process.env.PATH ?? '').split(':')]
  return dirs.find((d) => existsSync(join(d, 'initdb')) && existsSync(join(d, 'psql'))) ?? null
}
const bin = postgresBin()
if (!bin && process.env.CI) throw new Error('Postgres が見つからない(identity を守る trigger を確かめられない)')
if (!bin) console.warn('loginIdentity: Postgres がないので飛ばした')
const skip = !bin

// ソケットの置き場所は短くする(長いと Postgres が断る)
const dir = bin ? mkdtempSync('/tmp/samasama-pg-') : ''
const args = (user: string) => ['-h', dir, '-p', '55432', '-U', user, '-d', 'postgres', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1']
// 失敗したときは、断った言葉を返す
function sql(text: string, user = 'auth_admin'): string {
  try {
    return execFileSync(join(bin!, 'psql'), [...args(user), '-c', text], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (e) {
    return `ERROR ${(e as { stderr: string }).stderr}`
  }
}
const ok = (text: string, user?: string) => {
  const out = sql(text, user)
  assert.ok(!out.startsWith('ERROR'), out)
  return out
}
const refused = (text: string) => assert.match(sql(text), /keep_login_identity: /)

before(() => {
  if (skip) return
  const quiet = { stdio: 'ignore' } as const
  execFileSync(join(bin!, 'initdb'), ['-D', join(dir, 'data'), '-U', 'root', '-A', 'trust', '-E', 'UTF8', '--locale=C', '-N'], quiet)
  execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-w', '-l', join(dir, 'log'), '-o', `-k ${dir} -p 55432 -c listen_addresses= -c fsync=off`, 'start'], quiet)
  ok(`
    CREATE ROLE auth_admin LOGIN; CREATE ROLE migrator LOGIN; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth AUTHORIZATION auth_admin;
    GRANT CREATE ON SCHEMA public TO migrator;
    SET ROLE auth_admin;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email varchar(255), email_confirmed_at timestamptz);
    CREATE TABLE auth.identities (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      identity_data jsonb NOT NULL, provider text NOT NULL, email text GENERATED ALWAYS AS (lower(identity_data ->> 'email')) STORED
    );
    GRANT USAGE ON SCHEMA auth TO migrator;
    GRANT SELECT, TRIGGER ON auth.users, auth.identities TO migrator;
  `, 'root')
  // 流す人は auth の持ち主ではない。2 回流しても同じ
  for (let i = 0; i < 2; i++) execFileSync(join(bin!, 'psql'), [...args('migrator'), '-f', join(process.cwd(), 'migrations/v2_32_keep_login_identity.sql')], { stdio: ['ignore', 'pipe', 'pipe'] })
  assert.equal(ok("SELECT count(*) FROM pg_trigger WHERE tgname = 'keep_login_identity'"), '1')
})
after(() => {
  if (skip) return
  execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' })
  rmSync(dir, { recursive: true, force: true })
})

const ID = '00000000-0000-4000-8000-000000000001'
// provider → アドレス(null = アドレスを持たない LINE・電話番号)
function person(email: string | null, identities: [provider: string, email: string | null][], confirmed = true) {
  ok(`DELETE FROM auth.users; INSERT INTO auth.users VALUES ('${ID}', ${email ? `'${email}'` : 'NULL'}, ${email && confirmed ? 'now()' : 'NULL'});
    ${identities.map(([p, e]) => `INSERT INTO auth.identities (user_id, provider, identity_data) VALUES ('${ID}', '${p}', '${JSON.stringify(e ? { sub: 'x', email: e } : { sub: 'x' })}');`).join('\n')}`)
}
const remove = (provider: string) => `DELETE FROM auth.identities WHERE user_id = '${ID}' AND provider = '${provider}'`
const left = () => ok('SELECT string_agg(provider, \',\' ORDER BY provider) FROM auth.identities')

test('ログインのアドレスの元になっている identity は外せない', { skip }, () => {
  // メールのコードの人。ほかの方法をつないであっても外せない
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'other@example.com'], ['custom:line', null]])
  refused(remove('email'))
  assert.equal(left(), 'custom:line,email,google')
  // Google だけで登録した人の Google。大文字と小文字の違いは同じアドレスと見る
  person('Hanako@example.com', [['google', 'HANAKO@example.com'], ['custom:line', null]])
  refused(remove('google'))
  // Google の側でアドレスが変わり、ログインのアドレスと同じものが 1 つもない人
  person('hanako@example.com', [['google', 'renamed@example.com'], ['custom:line', null]])
  refused(remove('google'))
  // 1 つの文で両方を外す
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'hanako@example.com']])
  refused(`DELETE FROM auth.identities WHERE user_id = '${ID}'`)
  assert.equal(left(), 'email,google')
})

test('同じアドレスの identity が残るとき・アドレスを持たない identity は外せる', { skip }, () => {
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'hanako@example.com'], ['custom:line', null], ['phone', null]])
  for (const p of ['custom:line', 'phone', 'google']) ok(remove(p))
  assert.equal(left(), 'email')
  // Google で登録してから、アドレスを変えた人の、前の Google
  person('new@example.com', [['google', 'hanako@example.com'], ['email', 'new@example.com']])
  ok(remove('google'))
  assert.equal(left(), 'email')
  // アドレスのない人(LINE だけ)
  person(null, [['custom:line', null], ['phone', null]])
  ok(remove('custom:line'))
  // LINE をつなぎ直す
  ok(`INSERT INTO auth.identities (user_id, provider, identity_data) VALUES ('${ID}', 'custom:line', '{"sub":"y"}')`)
  assert.equal(left(), 'custom:line,phone')
})

test('利用者の削除・アドレスの変更・Auth の片付けを妨げない', { skip }, () => {
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'other@example.com'], ['custom:line', null]])
  // 本人・運営によるアドレスの変更(Auth は identity を書き換えてから利用者を書き換える)
  ok(`BEGIN; UPDATE auth.identities SET identity_data = '{"sub":"x","email":"new@example.com"}' WHERE provider = 'email'; UPDATE auth.users SET email = 'new@example.com'; COMMIT;`)
  refused(remove('email'))
  // 退会・管理 API の削除
  ok(`DELETE FROM auth.users WHERE id = '${ID}'`)
  assert.equal(ok('SELECT count(*) FROM auth.identities'), '0')
  // コードを入れずにやめた人が、Google で入った(Auth は、確かめていないメールの identity を消してから、確かめた印を付ける)
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'other@example.com']], false)
  ok(remove('email'))
})

test('2 つを同時に外しても、1 つは残る', { skip }, async () => {
  person('hanako@example.com', [['email', 'hanako@example.com'], ['google', 'hanako@example.com']])
  const first = spawn(join(bin!, 'psql'), [...args('auth_admin'), '-c', `BEGIN; ${remove('google')}; SELECT pg_sleep(1); COMMIT;`], { stdio: 'ignore' })
  const done = new Promise((resolve) => first.on('exit', resolve))
  for (let i = 0; i < 50 && ok("SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep'") === '0'; i++) await new Promise((r) => setTimeout(r, 20))
  refused(remove('email'))
  assert.equal(await done, 0)
  assert.equal(left(), 'email')
})
