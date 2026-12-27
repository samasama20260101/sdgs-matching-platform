// 移行の SQL を本物の Postgres で確かめるための、使い捨ての DB(loginIdentity.test.ts・replyAndNewsMailDb.test.ts)。
// Postgres は手元(Homebrew)と CI(ubuntu の像に入っている)のものを使う。CI で見つからなければ落とす。手元にないときは skip が true
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

function postgresBin(): string | null {
  const list = (dir: string, suffix: string) => (existsSync(dir) ? readdirSync(dir).sort().reverse().map((d) => join(dir, d, suffix)) : [])
  const dirs = [...list('/usr/lib/postgresql', 'bin'), ...list('/opt/homebrew/opt', 'bin').filter((d) => d.includes('/postgresql@')), ...(process.env.PATH ?? '').split(':')]
  return dirs.find((d) => existsSync(join(d, 'initdb')) && existsSync(join(d, 'psql'))) ?? null
}

// defaultUser: sql・ok を流す人。立てた直後にいるのは root だけ
export function disposablePostgres(name: string, port: number, defaultUser = 'root') {
  const bin = postgresBin()
  if (!bin && process.env.CI) throw new Error(`Postgres が見つからない(${name})`)
  if (!bin) console.warn(`${name}: Postgres がないので飛ばした`)
  // ソケットの置き場所は短くする(長いと Postgres が断る)
  const dir = bin ? mkdtempSync('/tmp/samasama-pg-') : ''
  const psql = bin ? join(bin, 'psql') : ''
  const args = (user = defaultUser) => ['-h', dir, '-p', String(port), '-U', user, '-d', 'postgres', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1']
  // 失敗したときは、断った言葉を返す
  const sql = (text: string, user?: string): string => {
    try {
      return execFileSync(psql, [...args(user), '-c', text], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    } catch (e) {
      return `ERROR ${(e as { stderr: string }).stderr}`
    }
  }
  return {
    skip: !bin, psql, args, sql,
    ok(text: string, user?: string) {
      const out = sql(text, user)
      assert.ok(!out.startsWith('ERROR'), out)
      return out
    },
    migrate: (file: string, user?: string) => execFileSync(psql, [...args(user), '-f', join(process.cwd(), 'migrations', file)], { stdio: ['ignore', 'pipe', 'pipe'] }),
    start() {
      const quiet = { stdio: 'ignore' } as const
      execFileSync(join(bin!, 'initdb'), ['-D', join(dir, 'data'), '-U', 'root', '-A', 'trust', '-E', 'UTF8', '--locale=C', '-N'], quiet)
      execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-w', '-l', join(dir, 'log'), '-o', `-k ${dir} -p ${port} -c listen_addresses= -c fsync=off`, 'start'], quiet)
    },
    stop() {
      execFileSync(join(bin!, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' })
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
