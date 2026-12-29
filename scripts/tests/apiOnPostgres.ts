// API の処理(route.ts)を、使い捨ての Postgres につないで動かすための道具(submissionOnce.test.ts・offersAndMembersDb.test.ts)。
// supabase-js の代わりに、テストする処理が使う形だけを SQL に直す。列は選ばず行ごと返す。使っていない条件が来たら落ちる
import Module from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import type { disposablePostgres } from './postgres'

type Row = Record<string, unknown>
type Result = { data: unknown; count: number | null; error: { code: string; message: string } | null }
type Db = ReturnType<typeof disposablePostgres>

const quote = (v: string) => `'${v.replaceAll("'", "''")}'`
const lit = (v: unknown): string => (v === null || v === undefined ? 'NULL' : Array.isArray(v) ? quote(`{${v.map((x) => JSON.stringify(x)).join(',')}}`) : typeof v === 'object' ? quote(JSON.stringify(v)) : quote(String(v)))

// onInsert: 行を入れる SQL を流す直前に、表の名前を渡す
export function supabaseOn(db: Db, onInsert: (table: string) => void = () => undefined) {
  // 待っているあいだにほかの処理も進むように、psql を別のプロセスで動かして待つ(同時に来た送信を確かめるため)
  async function run(query: string): Promise<Result> {
    try {
      const { stdout } = await promisify(execFile)(db.psql, [...db.args(), '-v', 'VERBOSITY=verbose', '-c', query])
      return { data: JSON.parse(stdout.trim() || 'null'), count: null, error: null }
    } catch (e) {
      const text = (e as { stderr: string }).stderr
      return { data: null, count: null, error: { code: text.match(/ERROR:\s+(\w{5}):/)?.[1] ?? '', message: text } }
    }
  }
  class Query implements PromiseLike<Result> {
    private where: string[] = []
    private tail = ''
    private one: 'single' | 'maybe' | null = null
    private write = ''
    constructor(private table: string) {}
    select() { return this }
    eq(k: string, v: unknown) { this.where.push(`${k} = ${lit(v)}`); return this }
    neq(k: string, v: unknown) { this.where.push(`${k} <> ${lit(v)}`); return this }
    lt(k: string, v: unknown) { this.where.push(`${k} < ${lit(v)}`); return this }
    lte(k: string, v: unknown) { this.where.push(`${k} <= ${lit(v)}`); return this }
    gt(k: string, v: unknown) { this.where.push(`${k} > ${lit(v)}`); return this }
    gte(k: string, v: unknown) { this.where.push(`${k} >= ${lit(v)}`); return this }
    // jsonb の項目(ai_sdg_suggestion->>key)は、SQL では項目の名前を引用符で囲む
    is(k: string, v: null) { this.where.push(`${k.replace(/->>(\w+)$/, "->>'$1'")} IS ${lit(v)}`); return this }
    not(k: string, op: 'is', v: null) { this.where.push(`${k} ${op.toUpperCase()} NOT ${lit(v)}`); return this }
    ilike(k: string, v: string) { this.where.push(`${k} ILIKE ${lit(v)}`); return this }
    in(k: string, v: unknown[]) { this.where.push(v.length ? `${k} IN (${v.map(lit).join(', ')})` : 'false'); return this }
    order(k: string, o: { ascending: boolean } = { ascending: true }) { this.tail += `${this.tail ? ',' : ' ORDER BY'} ${k} ${o.ascending ? 'ASC' : 'DESC'}`; return this }
    limit(n: number) { this.tail += ` LIMIT ${n}`; return this }
    range(from: number, to: number) { this.tail += ` LIMIT ${to - from + 1} OFFSET ${from}`; return this }
    single() { this.one = 'single'; return this }
    maybeSingle() { this.one = 'maybe'; return this }
    insert(values: Row | Row[]) {
      const list = [values].flat()
      this.write = `INSERT INTO ${this.table} (${Object.keys(list[0]).join(', ')}) VALUES ${list.map((r) => `(${Object.values(r).map(lit).join(', ')})`).join(', ')}`
      return this
    }
    upsert(values: Row | Row[], options: { onConflict: string; ignoreDuplicates?: boolean }) {
      this.insert(values)
      this.write += options.ignoreDuplicates ? ' ON CONFLICT DO NOTHING' : ` ON CONFLICT (${options.onConflict}) DO UPDATE SET ${Object.keys([values].flat()[0]).map((k) => `${k} = EXCLUDED.${k}`).join(', ')}`
      return this
    }
    update(values: Row) { this.write = `UPDATE ${this.table} SET ${Object.entries(values).map(([k, v]) => `${k} = ${lit(v)}`).join(', ')}`; return this }
    delete() { this.write = `DELETE FROM ${this.table}`; return this }
    private async result(): Promise<Result> {
      if (this.write.startsWith('INSERT')) onInsert(this.table)
      const where = this.where.length ? ` WHERE ${this.where.join(' AND ')}` : ''
      const r = await run(`WITH q AS (${this.write ? `${this.write}${where} RETURNING *` : `SELECT * FROM ${this.table}${where}${this.tail}`}) SELECT coalesce(json_agg(q), '[]') FROM q`)
      if (r.error) return r
      const rows = r.data as Row[]
      if (this.one === 'single' && rows.length !== 1) return { data: null, count: null, error: { code: 'PGRST116', message: `${rows.length} rows` } }
      return { data: this.one ? rows[0] ?? null : rows, count: rows.length, error: null }
    }
    then<A, B>(resolve?: ((r: Result) => A | PromiseLike<A>) | null, reject?: ((e: unknown) => B | PromiseLike<B>) | null) { return this.result().then(resolve, reject) }
  }
  return {
    from: (table: string) => new Query(table),
    rpc: (name: string, args: Row = {}) => run(`SELECT to_json(${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')}))`),
    auth: { getUser: async () => ({ data: { user: null }, error: null }), admin: { deleteUser: async () => ({ error: null }) } },
  }
}

// 差し替える部品('@/lib/…' の形で書く)。after に渡された処理(関数か Promise)はためておき、runAfter で動かして待つ
export function stubModules(stubs: Record<string, unknown>) {
  let pending: (Promise<unknown> | (() => unknown))[] = []
  const loader = Module as unknown as { _load: (request: string, parent: unknown, isMain: boolean) => unknown }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const file = request.replace(/\.ts$/, '')
    const name = Object.keys(stubs).find((k) => file === k || (k.startsWith('@/') && file.endsWith(`/src/${k.slice(2)}`)) || (k.startsWith('@/lib/server/') && file === `./${k.slice('@/lib/server/'.length)}`))
    if (name) return stubs[name]
    const loaded = load.call(this, request, parent, isMain)
    return request === 'next/server' ? { ...(loaded as object), after: (task: Promise<unknown> | (() => unknown)) => pending.push(task) } : loaded
  }
  return {
    waiting: () => pending.length,
    // 動かした処理が、さらに after を呼ぶことがある
    async runAfter() {
      while (pending.length > 0) {
        const list = pending
        pending = []
        for (const task of list) await (typeof task === 'function' ? task() : task)
      }
    },
  }
}

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
export async function callApi(path: string, method: string, o: { params?: Record<string, string>; json?: unknown; headers?: Record<string, string>; query?: string } = {}) {
  const route = (await import(join(process.cwd(), 'src/app/api', path, 'route.ts'))) as Record<string, Handler>
  const request = new Request(`https://example.invalid/api/${path}${o.query ?? ''}`, { method, headers: o.headers, body: o.json === undefined ? undefined : JSON.stringify(o.json) })
  const response = await route[method](request, { params: Promise.resolve(o.params ?? {}) })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}
