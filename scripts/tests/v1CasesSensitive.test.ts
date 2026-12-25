// v1 で届いた相談は、v2 の分類を通っていないので機微として扱う(migrations/v2_06 と v2_33、#191)。実行: npm run test:units
// 使い捨ての Postgres に、この 2 本が読む列だけの cases を作って確かめる。Postgres の探し方は loginIdentity.test.ts と同じ
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { SENSITIVE_REASONS } from '../../src/lib/domain/sensitivity'

function postgresBin(): string | null {
  const list = (dir: string, suffix: string) => (existsSync(dir) ? readdirSync(dir).sort().reverse().map((d) => join(dir, d, suffix)) : [])
  const dirs = [...list('/usr/lib/postgresql', 'bin'), ...list('/opt/homebrew/opt', 'bin').filter((d) => d.includes('/postgresql@')), ...(process.env.PATH ?? '').split(':')]
  return dirs.find((d) => existsSync(join(d, 'initdb')) && existsSync(join(d, 'psql'))) ?? null
}
const bin = postgresBin()
if (!bin && process.env.CI) throw new Error('Postgres が見つからない(v1 の相談の機微の印を確かめられない)')
if (!bin) console.warn('v1CasesSensitive: Postgres がないので飛ばした')
const skip = !bin

const dir = bin ? mkdtempSync('/tmp/samasama-pg-') : ''
const base = ['-h', dir, '-p', '55433', '-U', 'root', '-d', 'postgres', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1']
const psql = (...rest: string[]) => execFileSync(join(bin!, 'psql'), [...base, ...rest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const V1 = `'{"title":"題","goals":[1]}'`
const V2 = `'{"version":4,"kind":"CLASSIFICATION"}'`

before(() => {
  if (skip) return
  const quiet = { stdio: 'ignore' } as const
  execFileSync(join(bin!, 'initdb'), ['-D', join(dir, 'data'), '-U', 'root', '-A', 'trust', '-E', 'UTF8', '--locale=C', '-N'], quiet)
  execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-w', '-l', join(dir, 'log'), '-o', `-k ${dir} -p 55433 -c listen_addresses= -c fsync=off`, 'start'], quiet)
  psql('-c', `
    CREATE TABLE cases (
      name text PRIMARY KEY, intake_qna jsonb, ai_sdg_suggestion jsonb, consultee_withdrawn_at timestamptz,
      is_sensitive boolean NOT NULL DEFAULT false, sensitive_reasons text[] NOT NULL DEFAULT '{}'
    );
    INSERT INTO cases (name, intake_qna, ai_sdg_suggestion) VALUES
      ('v1_words_only', '{"indicators":[]}', ${V1}),
      ('v1_indicator', '{"indicators":["16.2.1"]}', ${V1}),
      ('v1_not_analyzed', '{"indicators":[]}', NULL),
      ('v2_plain', '{"indicators":["1.1.1"]}', ${V2}),
      ('v2_refused', '{"indicators":[]}', '{"version":4,"kind":"REFUSED"}');
    INSERT INTO cases (name, ai_sdg_suggestion, sensitive_reasons) VALUES ('cleared', ${V1}, '{ADMIN_CLEARED}');
    INSERT INTO cases (name, consultee_withdrawn_at) VALUES ('withdrawn', now());
  `)
  // 2 回流しても同じ
  for (let i = 0; i < 2; i++) for (const f of ['v2_06_backfill_sensitivity.sql', 'v2_33_v1_cases_sensitive.sql']) psql('-f', join(process.cwd(), 'migrations', f))
})
after(() => {
  if (skip) return
  execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' })
  rmSync(dir, { recursive: true, force: true })
})

const row = (name: string) => psql('-c', `SELECT is_sensitive, array_to_string(sensitive_reasons, ',') FROM cases WHERE name = '${name}'`)

test('v1 の相談は、本文にだけ書いたものも、AI の処理が済んでいないものも機微になる', { skip }, () => {
  assert.equal(row('v1_words_only'), 't|AI_UNAVAILABLE')
  assert.equal(row('v1_not_analyzed'), 't|AI_UNAVAILABLE')
  assert.equal(row('v1_indicator'), 't|INDICATOR,AI_UNAVAILABLE')
  assert.ok((SENSITIVE_REASONS as readonly string[]).includes('AI_UNAVAILABLE'))
})

test('v2 で分類した相談・運営が外した相談・相談者が退会した相談は変えない', { skip }, () => {
  assert.equal(row('v2_plain'), 'f|')
  assert.equal(row('v2_refused'), 'f|')
  assert.equal(row('cleared'), 'f|ADMIN_CLEARED')
  assert.equal(row('withdrawn'), 'f|')
})
