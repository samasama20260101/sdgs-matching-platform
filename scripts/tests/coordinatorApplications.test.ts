// コーディネーターの新しい申し込みの開け閉め(#212)。DB は偽物。実行: npm run test:units
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stubModules, callApi } from './apiOnPostgres'
import { coordinatorApplicationsOpen, coordinatorTerms } from '../../src/lib/coordinatorApplications'

const ORG = '00000000-0000-4000-8000-000000000001'
let inserted: string[] = []
let tables: string[] = []
let rows: Record<string, unknown>[] = []
const table = (name: string) => {
  tables.push(name)
  const result = { data: name === 'coordinator_plans' ? [{ plan: 'TRIAL', fee_yen: null, months: 6 }] : { id: 'contract-1', display_id: 'ORG-1' }, error: null }
  const q = {
    select: () => q, eq: () => q, single: async () => result,
    insert: (row: Record<string, unknown>) => { inserted.push(name); rows.push(row); return q },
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
const TERMS = { COORDINATOR_TERMS_VERSION: 'v1', COORDINATOR_TERMS_URL: 'https://example.com/terms.pdf' }
const NAMES = ['COORDINATOR_APPLICATIONS_OPEN', 'COORDINATOR_TERMS_VERSION', 'COORDINATOR_TERMS_URL']
const set = (env: Record<string, string | undefined>) => { for (const name of NAMES) { if (env[name] === undefined) delete process.env[name]; else process.env[name] = env[name] } }
beforeEach(() => { inserted = []; tables = []; rows = [] })

test('既定は閉じている。「true」のときだけ開く', () => {
  for (const v of [undefined, '', 'false', '1', 'TRUE', 'yes']) assert.equal(coordinatorApplicationsOpen({ ...TERMS, COORDINATOR_APPLICATIONS_OPEN: v }), false, String(v))
  for (const v of ['true', ' true\n']) assert.equal(coordinatorApplicationsOpen({ ...TERMS, COORDINATOR_APPLICATIONS_OPEN: v }), true)
})

test('約款の版と https のページがそろわなければ、「true」でも開かない', () => {
  const open = { COORDINATOR_APPLICATIONS_OPEN: 'true' }
  for (const terms of [{}, { COORDINATOR_TERMS_VERSION: 'v1' }, { COORDINATOR_TERMS_URL: TERMS.COORDINATOR_TERMS_URL }, { ...TERMS, COORDINATOR_TERMS_VERSION: ' ' }, { ...TERMS, COORDINATOR_TERMS_URL: 'http://example.com/terms.pdf' }, { ...TERMS, COORDINATOR_TERMS_URL: '/terms' }, { ...TERMS, COORDINATOR_TERMS_URL: 'javascript:alert(1)' }]) {
    assert.equal(coordinatorApplicationsOpen({ ...open, ...terms }), false, JSON.stringify(terms))
    assert.equal(coordinatorTerms(terms), null, JSON.stringify(terms))
  }
  assert.deepEqual(coordinatorTerms(TERMS), { version: 'v1', url: 'https://example.com/terms.pdf' })
})

test('本番の設定(wrangler.jsonc)には、申し込みを開く値も約款も書かない', () => {
  const config = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8')
  const production = config.slice(config.indexOf('"production": {'))
  for (const name of NAMES) assert.ok(!production.includes(`"${name}"`) && config.includes(`"${name}"`), name)
})

test('閉じているあいだは、申し込みの API がどちらも断り、DB に触らない', async () => {
  set(TERMS)
  for (const method of ['GET', 'POST']) {
    const r = await callApi('coordinator/application', method, method === 'POST' ? { json: {} } : {})
    assert.equal(r.status, 403, method)
    assert.equal(r.body.code, 'APPLICATIONS_CLOSED', method)
  }
  assert.deepEqual(tables, [])
})

test('開いているあいだは、申し込みの内容を見るところまで進む', async () => {
  set({ ...TERMS, COORDINATOR_APPLICATIONS_OPEN: 'true' })
  assert.equal((await callApi('coordinator/application', 'GET')).status, 200)
  const r = await callApi('coordinator/application', 'POST', { json: {} })
  assert.deepEqual([r.status, r.body.code], [400, 'INVALID'])
})

test('申し込みは、画面で同意した約款の版が今の版と違えば、何も書かずに断る', async () => {
  set({ ...TERMS, COORDINATOR_APPLICATIONS_OPEN: 'true' })
  const json = { organizationId: null, newOrganization: { name: '見本市', orgType: 'MUNICIPALITY' }, assignment: { nationwide: false, regionCodes: [], municipalityCode: '131016', issueAreas: [] }, plan: 'TRIAL', contact, acceptSupporterTerms: true, declareAdult: true }
  assert.equal((await callApi('coordinator/application', 'POST', { json })).status, 400)
  const r = await callApi('coordinator/application', 'POST', { json: { ...json, termsVersion: 'v0' } })
  assert.deepEqual([r.status, r.body.code, tables], [409, 'TERMS_CHANGED', []])
})

const annual = (termsVersion?: string) => callApi('support/coordinator/contract', 'POST', { json: { face: `org:${ORG}`, termsVersion } })
test('新しい申し込みを閉じていても、契約のある団体の本契約の申し込みは、約款が決まっていれば受け、同意した版を残す', async () => {
  set(TERMS)
  assert.equal((await annual('v1')).status, 200)
  assert.deepEqual(inserted, ['coordinator_contracts', 'audit_logs'])
  assert.deepEqual([rows[0].terms_version, rows[0].terms_url, typeof rows[0].terms_agreed_at], ['v1', TERMS.COORDINATOR_TERMS_URL, 'string'])
})

test('本契約の申し込みも、約款が決まっていないあいだ・同意していない・前の版への同意では受けない', async () => {
  set({ COORDINATOR_APPLICATIONS_OPEN: 'true' })
  assert.deepEqual([(await annual('v1')).body.code], ['APPLICATIONS_CLOSED'])
  set(TERMS)
  assert.deepEqual([(await annual()).status, (await annual('v0')).body.code], [400, 'TERMS_CHANGED'])
  assert.deepEqual(inserted, [])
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
