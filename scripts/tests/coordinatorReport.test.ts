// コーディネーターのレポート(/api/support/coordinator/stats?format=report): 契約と2段階認証の関門、範囲ごとの列、応答と監査ログに残さない物。実行: npm run test:units
// 数の伏せ方は coordinatorStats.test.ts で見る。ここでは DB の読み込みだけを差し替え、API と集計は本物を動かす
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { NextResponse } from 'next/server'
import { callApi, stubModules } from './apiOnPostgres'

type Team = { municipalityCode: string | null; regionCodes: string[] }
const ORG = '00000000-0000-4000-8000-000000000001', TEAM = '00000000-0000-4000-8000-000000000002'
let mfa = true
let contracted = true
let team: Team = { municipalityCode: null, regionCodes: [] }
let audits: Record<string, unknown>[] = []
const case_ = (n: number, region: string | null, municipality: string | null, status = 'OPEN') => Array.from({ length: n }, (_, i) => ({ id: `${region}-${municipality}-${status}-${i}`, subject_type: 'PERSON', status, region_code: region, municipality_code: municipality, indicators: ['4.1.1'], title: '相談の題', description_free: '相談の本文' }))
const CASES = [...case_(12, 'JP-40', '401307'), ...case_(8, 'JP-40', null, 'RESOLVED'), ...case_(9, 'JP-41', null), ...case_(20, 'JP-13', null), ...case_(3, 'JP-01', null)]
const DATA: Record<string, unknown> = {
  cases: CASES,
  municipalities: { name: '見本市', prefecture_code: 'JP-40' },
  regions: [['JP-40', '福岡県', 'Fukuoka'], ['JP-41', '佐賀県', 'Saga']].map(([code, name_local, name_en]) => ({ code, name_local, name_en })),
}
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: (table: string) => {
    const q: Record<string, unknown> = {}
    for (const f of ['select', 'gte', 'neq', 'eq', 'in', 'order', 'range']) q[f] = () => q
    q.single = async () => ({ data: DATA[table], error: null })
    q.insert = async (row: Record<string, unknown>) => { audits.push(row); return { error: null } }
    q.then = (resolve: (r: unknown) => unknown) => resolve({ data: DATA[table], error: null })
    return q
  } } },
  '@/lib/server/coordinator': {
    requireCoordinator: async () => (contracted ? { userId: 'u', organizationId: ORG, rf: { label: '見本の団体', face: { kind: 'ORGANIZATION', organizationId: ORG, mfaVerified: mfa } } } : { response: NextResponse.json({ code: 'NOT_COORDINATOR' }, { status: 403 }) }),
    loadTeams: async () => new Map([[ORG, [{ id: TEAM, name: null, memberIds: [], nationwide: false, issueAreas: [], ...team }]]]),
    teamFor: (teams: unknown[]) => teams[0],
    caseIdsWithOffers: async () => new Set(),
    indicatorCodesOf: (x: unknown) => x,
    municipalityParents: async () => new Map(),
  },
  '@/lib/server/mfaPolicy': { requireMfaForSensitive: () => true },
  '@/lib/server/supportAuth': { caseBlockedResponse: (b: { reason: string }) => NextResponse.json({ code: `${b.reason}_REQUIRED` }, { status: 403 }) },
})
beforeEach(async () => { await runAfter(); mfa = true; contracted = true; team = { municipalityCode: null, regionCodes: [] }; audits = [] })

type Body = { range: string; block: string | null; own: { name: { local: string } } | null; columns: { key: string }[]; report: { total: number | null; subjects: { PERSON: { total: number; cells: (number | null)[] } } } }
const report = async (query = '') => { const r = await callApi('support/coordinator/stats', 'GET', { query: `?face=org:${ORG}&format=report${query}` }); return { status: r.status, body: r.body as unknown as Body, code: r.body.code } }

test('契約のない団体と、2段階認証がまだの人には返さず、作った記録も残さない', async () => {
  contracted = false
  assert.deepEqual([(await report()).status, (await report()).code], [403, 'NOT_COORDINATOR'])
  contracted = true
  mfa = false
  assert.deepEqual([(await report()).status, (await report()).code], [403, 'MFA_REQUIRED'])
  assert.deepEqual(audits, [])
})

test('相談の題・本文・番号は応答に出ない。監査ログには期間・範囲・担当だけを残し、件数は残さない', async () => {
  const { status, body } = await report('&period=quarter')
  assert.equal(status, 200)
  assert.doesNotMatch(JSON.stringify(body), /相談の題|相談の本文|JP-40-|401307/)
  assert.deepEqual(audits, [{ actor_user_id: 'u', organization_id: ORG, action: 'coordinator.report', target_table: 'cases', metadata: { period: 'quarter', range: 'all', block: null, team_id: TEAM } }])
})

test('範囲ごとに、紙に載せる地域が変わる', async () => {
  const seen = async (query = '') => { const { body } = await report(query); return [body.block, body.own?.name.local ?? null, body.report.total, body.columns.map((c) => c.key), body.report.subjects.PERSON.cells] }
  // 全国: 地方ごと。伏せた 3 件(北海道)が引き算で分からないように、次に小さい関東の 20 件も伏せる
  assert.deepEqual(await seen(), [null, null, 52, ['hokkaido', 'tohoku', 'kanto', 'chubu', 'kinki', 'chugoku', 'shikoku', 'kyushu'], [null, null, null, null, null, null, null, 29]])
  // 担当の都道府県。両方を載せると、足して全体と同じになり、会社・地域が 0 件だと分かる
  team = { municipalityCode: null, regionCodes: ['JP-40', 'JP-41'] }
  assert.deepEqual(await seen('&range=mine'), [null, null, 29, ['JP-40', 'JP-41'], [20, null]])
  // 市区町村: 自分の市 ⊂ 県。全国は「集計範囲の全体」と同じなので、列にしない
  team = { municipalityCode: '401307', regionCodes: [] }
  assert.deepEqual(await seen(), [null, null, 52, ['own', 'JP-40'], [12, 20]])
  assert.deepEqual(await seen('&range=mine'), [null, '見本市', 12, [], []])
})
