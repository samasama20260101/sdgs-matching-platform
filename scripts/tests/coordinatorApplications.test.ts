// コーディネーターの新しい申し込みの開け閉め(#212)。DB は偽物。実行: npm run test:units
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stubModules, callApi } from './apiOnPostgres'
import { coordinatorApplicationsOpen } from '../../src/lib/coordinatorApplications'

const ORG = '00000000-0000-4000-8000-000000000001'
let inserted: string[] = []
let tables: string[] = []
const table = (name: string) => {
  tables.push(name)
  const result = { data: name === 'coordinator_plans' ? [{ plan: 'TRIAL', fee_yen: null, months: 6 }] : { id: 'contract-1', display_id: 'ORG-1' }, error: null }
  const q = {
    select: () => q, eq: () => q, single: async () => result,
    insert: () => { inserted.push(name); return q },
    then: (resolve: (r: typeof result) => unknown) => Promise.resolve(result).then(resolve),
  }
  return q
}
const contact = { department: '福祉課', name: '山田', email: 'yamada@example.com' }
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: table } },
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ appUser: { id: 'user-1' } }) },
  '@/lib/faces': { loadFaces: async () => ({ organizations: [], individual: null }), canSupportNow: async () => true },
  '@/lib/server/supportAuth': {},
  '@/lib/server/consents': {},
  '@/lib/server/opsNotify': { notifyOps: async () => undefined },
  '@/lib/server/coordinator': { requireCoordinator: async () => ({ organizationId: ORG, userId: 'user-1', orgType: 'MUNICIPALITY', rf: { label: '団体' } }) },
  '@/lib/server/coordinatorSettings': { loadContracts: async () => new Map([[ORG, [{ contact }]]]) },
})
const set = (value?: string) => { if (value === undefined) delete process.env.COORDINATOR_APPLICATIONS_OPEN; else process.env.COORDINATOR_APPLICATIONS_OPEN = value }
beforeEach(() => { inserted = []; tables = [] })

test('既定は閉じている。「true」のときだけ開く', () => {
  for (const v of [undefined, '', 'false', '1', 'TRUE', 'yes']) assert.equal(coordinatorApplicationsOpen({ COORDINATOR_APPLICATIONS_OPEN: v }), false, String(v))
  for (const v of ['true', ' true\n']) assert.equal(coordinatorApplicationsOpen({ COORDINATOR_APPLICATIONS_OPEN: v }), true)
})

test('閉じているあいだは、申し込みの API がどちらも断り、DB に触らない', async () => {
  set()
  for (const method of ['GET', 'POST']) {
    const r = await callApi('coordinator/application', method, method === 'POST' ? { json: {} } : {})
    assert.equal(r.status, 403, method)
    assert.equal(r.body.code, 'APPLICATIONS_CLOSED', method)
  }
  assert.deepEqual(tables, [])
})

test('開いているあいだは、申し込みの内容を見るところまで進む', async () => {
  set('true')
  assert.equal((await callApi('coordinator/application', 'GET')).status, 200)
  const r = await callApi('coordinator/application', 'POST', { json: {} })
  assert.deepEqual([r.status, r.body.code], [400, 'INVALID'])
})

test('閉じていても、契約のある団体の本契約の申し込みは受ける', async () => {
  set()
  const r = await callApi('support/coordinator/contract', 'POST', { json: { face: `org:${ORG}` } })
  assert.equal(r.status, 200)
  assert.deepEqual(inserted, ['coordinator_contracts', 'audit_logs'])
})

// 入口を足したときに、閉じていても出てしまうのを防ぐ
test('申し込みへの入口は、受け付けているかを見て出す', () => {
  const src = join(process.cwd(), 'src')
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
  const entries = files.flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n').filter((l) => l.includes('/support/join/coordinator')).map((l) => ({ f, l })))
  assert.equal(entries.length, 3)
  for (const { f, l } of entries) assert.match(l, /\{(me\.coordinatorApplicationsOpen|applicationsOpen|canApply) && /, f)
  assert.match(readFileSync(join(src, 'app/[locale]/support/page.tsx'), 'utf8'), /const canApply = applicationsOpen && /)
  assert.match(readFileSync(join(src, 'app/[locale]/support/join/coordinator/page.tsx'), 'utf8'), /\{me\.coordinatorApplicationsOpen \? \(/)
})
