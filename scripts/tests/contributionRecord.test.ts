// 社会貢献の記録のうち、本人のほかの人に見せる中身(証明)と、本人に返す中身。実行: npm run test:units
// 1. 載せるものの決まり(src/lib/domain/contributionRecord.ts) 2. 本物の API を、DB だけ偽物にして呼ぶ 3. 名前をサーバーに送らない
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stubModules } from './apiOnPostgres'
import { certificateRecord, publicRecord, recordIssuer, recordLabelKey, type OwnRow } from '../../src/lib/domain/contributionRecord'
import { summarizeContributions } from '../../src/lib/domain/score'
import { shownCases } from '../../src/lib/domain/shownCases'
import { INTAKE_INDICATORS } from '../../src/lib/constants/intakeIndicators'
import { EXTRA_SENSITIVE_INDICATORS } from '../../src/lib/domain/sensitivity'

const row = (o: Partial<OwnRow>): OwnRow => ({ kind: 'RESOLVED', indicator_codes: [], case_id: 'c1', organization_id: null, created_at: '2026-12-18T03:00:00Z', ...o })
const now = new Date().toISOString()

// ---------------------------------------------------------------------------
// 1. 載せるもの
// ---------------------------------------------------------------------------
test('命や暴力などに関わる指標が付いた相談は、一緒に付いた指標も載せない。件数には入れる', () => {
  const sensitive = [...INTAKE_INDICATORS.filter((i) => i.urgent).map((i) => i.id), ...EXTRA_SENSITIVE_INDICATORS]
  assert.ok(sensitive.length > 20)
  const record = (code: string) => {
    const rows = [row({ indicator_codes: [code, '4.4.1'] })]
    return publicRecord(rows, shownCases(rows, [{ id: 'c1', is_sensitive: false, is_minor: false, consultee_withdrawn_at: null }]))
  }
  for (const code of sensitive) assert.deepEqual(record(code), { resolvedCases: 1, thanks: 0, helped: 0, indicators: [] }, code)
  // 本人の画面には出すが、ほかの人には見せない指標は、その番号だけを外す
  for (const code of ['11.7.2', '8.7.1', '3.3.2', '3.d.2']) assert.deepEqual(record(code).indicators, [{ code: '4.4.1', count: 1 }], code)
})

test('伏せる相談(機微・18歳未満)と、読めなかった相談の指標は、番号によらず載せない。件数には入れる', () => {
  const rows = [row({ case_id: 'open', indicator_codes: ['4.4.1'] }), row({ case_id: 'hidden', indicator_codes: ['4.4.1', '11.2.1'] })]
  assert.deepEqual(publicRecord(rows, new Set(['open'])), { resolvedCases: 2, thanks: 0, helped: 0, indicators: [{ code: '4.4.1', count: 1 }] })
  assert.deepEqual(publicRecord(rows, new Set()).indicators, [])
})

test('選択肢にない番号は載せない。会社・地域の選択肢の番号は、文言を付けて載せる', () => {
  assert.deepEqual(publicRecord([row({ indicator_codes: ['99.9.9', '8.2.1'] })], new Set(['c1'])).indicators, [{ code: '8.2.1', count: 1 }])
  assert.deepEqual(['4.4.1', '8.2.1', '3.d.1', '99.9.9'].map(recordLabelKey), ['indicator.4_4_1', 'orgIndicator.COMPANY.8_2_1', 'orgIndicator.COMMUNITY.3_d_1', null])
})

test('指標は件数の多い順・番号の順で、記録の新しい順が分からない', () => {
  const rows = [row({ case_id: 'a', indicator_codes: ['12.3.1'] }), row({ case_id: 'b', indicator_codes: ['4.4.1', '2.1.1'] }), row({ case_id: 'c', indicator_codes: ['4.4.1'] })]
  const open = new Set(['a', 'b', 'c'])
  const expected = [{ code: '4.4.1', count: 2 }, { code: '2.1.1', count: 1 }, { code: '12.3.1', count: 1 }]
  assert.deepEqual(publicRecord(rows, open).indicators, expected)
  assert.deepEqual(publicRecord([rows[2], rows[0], rows[1]], open).indicators, expected)
})

test('載せる項目は 4 つだけ。日付・団体・相談の番号は入らない', () => {
  const r = publicRecord([row({ organization_id: 'org-1', indicator_codes: ['4.4.1'] }), row({ kind: 'THANKS', organization_id: 'org-1' })], new Set(['c1']))
  assert.deepEqual(r, { resolvedCases: 1, thanks: 1, helped: 0, indicators: [{ code: '4.4.1', count: 1 }] })
})

test('証明: 立場ごとの数を足すと件数になり、期間は日本時間の年月だけ', () => {
  const rows = [
    row({ case_id: 'a', organization_id: 'o1', created_at: '2026-12-31T15:30:00Z' }), // 日本では 2027 年 1 月
    row({ case_id: 'a', kind: 'CORRECTION', organization_id: 'o1', created_at: '2027-03-01T00:00:00Z' }),
    row({ case_id: 'b', organization_id: 'o1' }), row({ case_id: 'c', organization_id: 'gone' }),
    row({ case_id: 'd', created_at: '2026-10-09T00:00:00Z' }), row({ case_id: 'd', kind: 'THANKS', created_at: '2027-04-01T00:00:00Z' }),
  ]
  const r = certificateRecord(rows, new Set(), new Map([['o1', '見本の相談室']]))!
  assert.deepEqual([r.resolvedCases, r.individual, r.organizations, r.from, r.to], [4, 1, [{ name: '見本の相談室', count: 2 }, { name: null, count: 1 }], '2026-10', '2027-01'])
  assert.equal(r.individual + r.organizations.reduce((n, o) => n + o.count, 0), r.resolvedCases)
  assert.equal(certificateRecord([row({ kind: 'THANKS' })], new Set(), new Map()), null)
  assert.deepEqual([recordIssuer('ja'), recordIssuer('en'), recordIssuer('es')], ['合同会社ｓａｍａｓａｍａ', 'samasama, LLC', 'samasama, LLC'])
})

test('手伝い(#242): 解決した相談の数・指標・ありがとうに混ざらず、別に数える。取り消した手伝いは数えない', () => {
  const help = (n: number, o: Partial<OwnRow> = {}) => row({ kind: 'HELPED', case_id: null, recruitment_application_id: `a${n}`, created_at: '2026-12-31T16:00:00Z', ...o })
  const resolved = [row({ indicator_codes: ['4.4.1'] }), row({ kind: 'THANKS' })]
  const open = new Set(['c1'])
  const rows = [help(3, { kind: 'CORRECTION' }), help(1), help(2), help(3), ...resolved]
  const { helped, ...rest } = publicRecord(rows, open)
  assert.equal(helped, 2)
  assert.deepEqual(rest, (({ helped: _helped, ...same }) => same)(publicRecord(resolved, open)))
  assert.deepEqual(summarizeContributions(rows, new Date('2027-01-31')), summarizeContributions(resolved, new Date('2027-01-31')))
  // 手伝いだけの人も証明を作れる。期間は確定した日(日本時間)の年月。取り消した手伝いだけの人は作れない
  const only = certificateRecord([help(1), help(2, { created_at: '2026-11-01T00:00:00Z' })], open, new Map())!
  assert.deepEqual(only, { resolvedCases: 0, thanks: 0, helped: 2, indicators: [], individual: 0, organizations: [], from: '2026-11', to: '2027-01' })
  assert.equal(certificateRecord([help(3, { kind: 'CORRECTION' }), help(3)], open, new Map()), null)
  // 相談の訂正(応募を指さない CORRECTION)では、手伝いは消えない
  assert.equal(publicRecord([row({ kind: 'CORRECTION' }), help(1)], open).helped, 1)
})

// ---------------------------------------------------------------------------
// 2. 本物の API
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>
let db: Record<string, Row[]> = {}
// PostgREST と同じく、1 回に返すのは 1,000 行まで。1 回に渡せる id は 200 まで
class Query {
  private filters: ((r: Row) => boolean)[] = []
  private cut: [number, number] = [0, Infinity]
  constructor(private table: string) {}
  select() { return this }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this }
  in(k: string, v: unknown[]) { assert.ok(v.length <= 200, `${this.table} に ${v.length} 件`); this.filters.push((r) => v.includes(r[k])); return this }
  order() { return this }
  maybeSingle() { return this.then((r) => ({ ...r, data: r.data[0] ?? null })) }
  limit(n: number) { this.cut = [0, n]; return this }
  range(from: number, to: number) { this.cut = [from, to + 1]; return this }
  then(resolve: (v: { data: Row[]; error: null }) => unknown) {
    return Promise.resolve({ data: (db[this.table] ?? []).filter((r) => this.filters.every((f) => f(r))).slice(...this.cut).slice(0, 1000), error: null }).then(resolve)
  }
}
let auth: Row = {}
let faces: { organizations: Row[]; individual: Row | null } = { organizations: [], individual: null }
let oldEnough = true
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: (t: string) => new Query(t) } },
  '@/lib/api/auth': { requireActiveAppUser: async () => auth },
  '@/lib/faces': { loadFaces: async () => faces, canSupportNow: async () => oldEnough },
  '@/lib/server/caseAccess': {}, '@/lib/server/supportCases': {}, '@/lib/server/recordPublications': { publicationToken: async () => null },
})
delete process.env.REQUIRE_MFA_FOR_SENSITIVE
const as = (aal: 'aal1' | 'aal2', supporter = true) => ({ appUser: { id: 'me' }, aal, consents: { terms: true, supporter } })
const ORG_FACE = { supporter: true, vettingStatus: 'APPROVED', isCoordinator: false, keepsOngoing: false, contractRequested: false, contractStartsOn: null }

async function call(path: string, params: Record<string, string> = {}) {
  const route = (await import(join(process.cwd(), 'src/app/api', path, 'route.ts'))) as { GET: (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response> }
  const response = await route.GET(new Request('https://example.invalid/'), { params: Promise.resolve(params) })
  return { status: response.status, text: await response.text() }
}
const get = async (path: string, params?: Record<string, string>) => {
  const { status, text } = await call(path, params)
  assert.equal(status, 200, text)
  return JSON.parse(text)
}
const contribution = (n: number, o: Row = {}): Row => ({ id: `r${n}`, user_id: 'me', kind: 'RESOLVED', case_id: `case-${n}`, organization_id: 'org-1', indicator_codes: ['4.4.1'], created_at: now, ...o })
function build(hidden: string[]) {
  auth = as('aal1')
  faces = { organizations: [ORG_FACE], individual: null }
  oldEnough = true
  db = {
    contributions: [contribution(1), contribution(2, { indicator_codes: hidden }), contribution(3, { indicator_codes: hidden }), contribution(9, { user_id: 'other' })],
    cases: [{ id: 'case-1', is_sensitive: false, is_minor: false }, { id: 'case-2', is_sensitive: true, is_minor: false }, { id: 'case-3', is_sensitive: false, is_minor: true }].map((c) => ({ ...c, consultee_withdrawn_at: null, status: 'RESOLVED', resolved_at: now })),
    organizations: [{ id: 'org-1', name: '見本の相談室' }],
    supporter_badges: [], case_indicators: [],
  }
}

test('伏せる相談は、2段階認証をしていても、番号・言葉・日付を返さない。件数には入れる', async () => {
  build(['1.2.1', '6.1.1'])
  const first = await call('support/contributions')
  const seen = JSON.parse(first.text)
  assert.deepEqual([seen.summary.resolvedCases, seen.summary.byIndicator, seen.lights.length], [3, { '4.4.1': 1 }, 3])
  assert.deepEqual(seen.lights.filter((l: Row) => l.withheld).map(({ key: _key, ...l }: Row) => l), Array(2).fill({ at: null, codes: [], words: [], thanked: false, withheld: true }))
  assert.equal((await get('support/indicators/[code]', { code: '1.2.1' })).mine, 0)
  // 相談の番号と、伏せたことの理由は返さない
  assert.doesNotMatch(first.text, /case-|sensitive|minor|indicatorsHidden|records/)
  // 伏せた番号が違っても、2段階認証をしても、返事は 1 文字も変わらない
  build(['3.4.2', '16.1.1'])
  assert.equal((await call('support/contributions')).text, first.text)
  auth = as('aal2')
  assert.equal((await call('support/contributions')).text, first.text)
  assert.equal((await get('support/indicators/[code]', { code: '3.4.2' })).mine, 0)
  assert.equal((await get('support/indicators/[code]', { code: '4.4.1' })).mine, 1)
  assert.deepEqual(seen.certificate.indicators, [{ code: '4.4.1', count: 1 }])
})

test('記録が DB の 1 回の上限(1,000 行)を超えても、合計が欠けない', async () => {
  build([])
  db.contributions = Array.from({ length: 2300 }, (_, i) => contribution(i))
  db.cases = db.contributions.map((r) => ({ id: r.case_id, is_sensitive: false, is_minor: false, consultee_withdrawn_at: null, status: 'RESOLVED', resolved_at: now }))
  db.case_indicators = db.cases.map((c, i) => ({ id: i, case_id: c.id, indicator_code: '4.4.1', status: 'CONFIRMED' }))
  const r = await get('support/contributions')
  assert.deepEqual([r.summary.resolvedCases, r.summary.byIndicator, r.certificate.resolvedCases, r.certificate.indicators, r.lights.length], [2300, { '4.4.1': 2300 }, 2300, [{ code: '4.4.1', count: 2300 }], 2300])
  const world = await get('support/indicators/[code]', { code: '4.4.1' })
  assert.deepEqual([world.resolved, world.mine], [{ count: 2300, growth: { month: 2300, year: 2300 } }, 2300])
})

test('世界の中で見る: 全体の数が 5 件に満たなければ、0 件のときも伏せる', async () => {
  build([])
  const link = (id: string) => ({ id, case_id: id, indicator_code: '4.4.1', status: 'CONFIRMED' })
  const old = new Date(Date.now() - 100 * 86_400_000).toISOString()
  const few = { count: null, growth: { month: null, year: null } }
  assert.deepEqual((await get('support/indicators/[code]', { code: '4.4.1' })).resolved, few)
  db.cases = Array.from({ length: 7 }, (_, i) => ({ id: `case-${i + 1}`, status: 'RESOLVED', resolved_at: i < 2 ? now : old, is_sensitive: false, is_minor: false }))
  db.case_indicators = db.cases.slice(0, 4).map((c) => link(c.id as string))
  assert.deepEqual((await get('support/indicators/[code]', { code: '4.4.1' })).resolved, few)
  db.case_indicators = db.cases.map((c) => link(c.id as string))
  assert.deepEqual((await get('support/indicators/[code]', { code: '4.4.1' })).resolved, { count: 7, growth: { month: null, year: 7 } })
})

test('支える側の立場がある人には規約への同意を求め、立場がなくなった人は同意がなくても自分の記録を見られる', async () => {
  build([])
  auth = as('aal1', false)
  const paths = async () => [(await call('support/contributions')).status, (await call('support/indicators/[code]', { code: '4.4.1' })).status]
  assert.deepEqual(await paths(), [403, 403])
  faces = { organizations: [], individual: { status: 'ACTIVE' } }
  assert.deepEqual(await paths(), [403, 403])
  // 団体を抜けた / 相談のためだけの団体 / 停止した団体 / 18歳未満: 同意の画面が出ない人
  for (const organizations of [[], [{ ...ORG_FACE, supporter: false }], [{ ...ORG_FACE, vettingStatus: 'SUSPENDED' }]]) {
    faces = { organizations, individual: null }
    assert.deepEqual(await paths(), [200, 200])
  }
  faces = { organizations: [ORG_FACE], individual: null }
  oldEnough = false
  assert.deepEqual(await paths(), [200, 200])
  assert.deepEqual(await get('me/record'), { hasRecord: true, token: null })
  db.contributions = [contribution(1, { kind: 'THANKS' })]
  assert.deepEqual(await get('me/record'), { hasRecord: false, token: null })
})

// ---------------------------------------------------------------------------
// 3. 証明の名前
// ---------------------------------------------------------------------------
test('証明の名前は画面の中だけで使い、送りも残しもしない', () => {
  for (const f of ['app/[locale]/support/contributions/certificate/page.tsx', 'components/support/CertificateSheet.tsx']) {
    const src = readFileSync(join(process.cwd(), 'src', f), 'utf8')
    assert.doesNotMatch(src, /apiFetch|fetch\(|supabase|Storage|useStoredValue|cookie|router|searchParams|history\.|location|console\./, f)
  }
})
