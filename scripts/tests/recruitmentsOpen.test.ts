// 手伝いの募集の入口(src/lib/recruitmentsOpen.ts、#242)。閉じているあいだに通すのは、応募した本人が、自分の応募を見る・取り下げる・参加を取り消す・やりとりを読むことだけ(支え手向け利用規約 第5条4項、プライバシーポリシー 第9条2項)。ほかの API は、ログインを見る前に断る。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stubModules } from './apiOnPostgres'
import { recruitmentsOpen } from '../../src/lib/recruitmentsOpen'

const never = () => { throw new Error('閉じているのに、中まで動いた') }
stubModules({
  'server-only': {}, '@/lib/supabase/server': { supabaseAdmin: { from: never, rpc: never, auth: { getUser: never } } },
  // 通した API は、ログインの関門まで進んで 401 になる(だれが何を見られるかは recruitmentApi.test.ts)
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ response: Response.json({ code: 'LOGIN' }, { status: 401 }) }), requireAdmin: never },
})

test('開くのは「true」のときだけ。設定がなければ閉じている', () => {
  for (const [value, open] of [[undefined, false], ['', false], ['false', false], ['1', false], ['TRUE', false], ['true', true], [' true\n', true]] as const) assert.equal(recruitmentsOpen({ RECRUITMENTS_OPEN: value }), open, String(value))
})

const API = join(process.cwd(), 'src/app/api')
const routes = (readdirSync(API, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('/route.ts') && /recruitments|recruit-applications/.test(f)).sort()

test('閉じているとき、通すのは自分の応募とやりとりを見る・取り下げる・参加を取り消すことだけ。ほかの募集と応募の API はすべて 403', async () => {
  delete process.env.RECRUITMENTS_OPEN
  const refused: string[] = [], passed: string[] = []
  for (const f of routes) {
    const route = (await import(join(API, f))) as Record<string, (r: Request, c: unknown) => Promise<Response>>
    for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].filter((m) => typeof route[m] === 'function')) {
      // やりとりの一覧は、自分の応募(個人)と団体の募集で、通すかどうかが違う
      for (const query of f.includes('talks') ? ['?face=individual', '?face=org:x'] : ['']) {
        const response = await route[method](new Request(`https://example.invalid/api${query}`, { method, body: method === 'GET' ? undefined : '{}' }), { params: Promise.resolve({ id: 'x', rid: 'x', aid: 'x' }) })
        const answer = [response.status, ((await response.json()) as { code: string }).code].join(' ')
        assert.ok(['403 RECRUITMENTS_CLOSED', '401 LOGIN'].includes(answer), `${method} ${f} ${answer}`)
        ;(answer.startsWith('401') ? passed : refused).push(`${method} ${f.replace('/route.ts', '')}${query}`)
      }
    }
  }
  assert.deepEqual(passed.sort(), [
    'GET support/recruit-applications', 'GET support/recruit-applications/[id]', 'PATCH support/recruit-applications/[id]', 'GET support/recruit-applications/[id]/messages', 'GET support/recruit-applications/talks?face=individual',
  ].sort())
  assert.deepEqual(refused.sort(), [
    'GET admin/recruitments', 'PATCH admin/recruitments/[id]',
    'GET support/orgs/[id]/recruitments', 'POST support/orgs/[id]/recruitments', 'GET support/orgs/[id]/recruitments/[rid]', 'PATCH support/orgs/[id]/recruitments/[rid]', 'PATCH support/orgs/[id]/recruitments/[rid]/applications/[aid]',
    'GET support/recruit-applications/[id]/photo', 'POST support/recruit-applications/[id]/messages', 'GET support/recruit-applications/talks?face=org:x',
    'GET support/recruitments', 'GET support/recruitments/[id]', 'POST support/recruitments/[id]/application',
  ].sort())
})

test('Staging は wrangler.jsonc で開け、本番の設定には書かない(本番は Secret で開ける。docs/operations.md §5.9)', () => {
  const [staging, production] = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8').split('"production": {')
  assert.match(staging, /"RECRUITMENTS_OPEN": "true"/)
  assert.doesNotMatch(production, /"RECRUITMENTS_OPEN"/)
})

test('設定を読むのはサーバーだけで、画面は /api/me の値を使う', () => {
  const src = join(process.cwd(), 'src')
  const users = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && readFileSync(join(src, f), 'utf8').includes('@/lib/recruitmentsOpen')).sort()
  assert.deepEqual(users, ['app/api/me/route.ts', 'lib/server/recruitmentNotices.ts', 'lib/server/recruitments.ts'])
  assert.match(readFileSync(join(src, 'app/api/me/route.ts'), 'utf8'), /recruitmentsOpen: recruitmentsOpen\(\)/)
})
