// 2段階認証がまだの人に伏せている相談について、一覧・絞り込み・並び・件数・朝のメールから何も分からないこと。実行: npm run test:units
// 本物の API を、DB だけ偽物にして呼ぶ。伏せた相談の分野・地域・種類だけが違う 2 つの DB で、返事が 1 文字も変わらないことを見る。
// 2段階認証をした人には違う返事になることも見て、空振りを防ぐ
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { stubModules } from './apiOnPostgres'
import { hasAuthenticator } from '../../src/lib/domain/authenticator'
import { buildCoordinatorMorningEmail, type MorningSection } from '../../src/lib/server/noticeEmail'
import { visibleCases, type CaseForVisibility, type SupporterFace } from '../../src/lib/domain/visibility'

type Row = Record<string, unknown>
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG = id(1), ME = id(2), OWNER = id(3)
let db: Record<string, Row[]> = {}
let mails = new Map<string, MorningSection[]>()
// Auth が返す、認証アプリの登録。'ERROR' = エラーが返る / 'THROW' = つながらない
type Factors = { factor_type: string; status: string }[] | undefined
let factorsOf: Record<string, Factors | 'ERROR' | 'THROW'> = {}
let authReads: string[] = []
const TOTP: Factors = [{ factor_type: 'totp', status: 'verified' }]
const getUserById = async (authId: string) => {
  authReads.push(authId)
  const factors = factorsOf[authId]
  if (factors === 'THROW') throw new Error('つながらない')
  return factors === 'ERROR' ? { data: { user: null }, error: new Error('読めない') } : { data: { user: { factors } }, error: null }
}

// PostgREST の代わり。使う条件だけを効かせ、知らない条件が来たら落とす。1 回に返すのは、本物と同じく 1,000 行まで。1 回に渡せる id は 200 まで
const MAX_ROWS = 1000
class Query {
  private filters: ((r: Row) => boolean)[] = []
  private one = false
  private cut: [number, number] = [0, Infinity]
  constructor(private table: string) {}
  select() { return this }
  private where(f: (r: Row) => boolean) { this.filters.push(f); return this }
  eq(k: string, v: unknown) { return this.where((r) => r[k] === v) }
  neq(k: string, v: unknown) { return this.where((r) => r[k] !== v) }
  gt(k: string, v: string) { return this.where((r) => String(r[k]) > v) }
  gte(k: string, v: string) { return this.where((r) => String(r[k]) >= v) }
  lte(k: string, v: string) { return this.where((r) => String(r[k]) <= v) }
  in(k: string, v: unknown[]) {
    assert.ok(v.length <= 200, `${k} に ${v.length} 件`)
    return this.where((r) => v.includes(r[k]))
  }
  not(k: string, op: string, v: string | null) {
    if (op === 'is' && v === null) return this.where((r) => r[k] !== null)
    assert.equal(op, 'in')
    return this.where((r) => !v!.includes(String(r[k])))
  }
  or(text: string) {
    if (text === 'is_sensitive.eq.true,is_minor.eq.true') return this.where((r) => r.is_sensitive === true || r.is_minor === true)
    const codes = text.split(',').map((x) => x.match(/^intake_qna->indicators\.cs\.\["(.+)"\]$/)![1])
    return this.where((r) => (r.indicators as string[]).some((c) => codes.includes(c)))
  }
  insert(row: Row) { db[this.table].push(row); return this }
  order() { return this }
  limit(n: number) { this.cut = [0, n]; return this }
  range(from: number, to: number) { this.cut = [from, to + 1]; return this }
  single() { this.one = true; return this }
  maybeSingle() { this.one = true; return this }
  then(resolve: (v: { data: unknown; error: null }) => unknown) {
    const rows = (db[this.table] ?? []).filter((r) => this.filters.every((f) => f(r))).slice(...this.cut).slice(0, MAX_ROWS)
    return Promise.resolve({ data: this.one ? rows[0] ?? null : rows, error: null }).then(resolve)
  }
}

let face: SupporterFace
const rf = () => ({ face, key: { kind: 'ORGANIZATION', organizationId: ORG }, label: '団体', phoneVerified: true, regionCodes: ['JP-43'], country: 'JP', nationwide: false, isCoordinator: true, areas: ['PERSON:1'] })
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from: (t: string) => new Query(t), auth: { admin: { getUserById } } } },
  '@/lib/server/supportAuth': { requireFace: async () => ({ userId: ME, rf: rf() }), caseBlockedResponse: (b: { reason: string }) => Response.json({ code: `${b.reason}_REQUIRED` }, { status: 403 }) },
  '@/lib/server/notifyUser': { sendCoordinatorMorning: async (sections: Map<string, MorningSection[]>) => { mails = sections; return sections.size } },
  '@/lib/server/publicSupporters': {}, '@/lib/server/suggestions': {},
})
process.env.CRON_SECRET = 'cron'
delete process.env.REQUIRE_MFA_FOR_SENSITIVE

const now = Date.now()
function addCase(n: number, o: Row = {}): Row {
  const indicators = (o.indicators as string[] | undefined) ?? ['6.1.1']
  return {
    id: id(100 + n), display_id: `CASE-${n}`, status: 'OPEN', visibility: 'LISTED', subject_type: 'PERSON', subject_organization_id: null, owner_user_id: OWNER, assignee_user_id: OWNER, proxy_organization_id: null,
    title: `題${n}`, description_free: '本文', intake_qna: { indicators }, indicators, urgency: null, is_sensitive: false, is_minor: false, affected_population: 1,
    region_country: 'JP', region_code: 'JP-27', municipality_code: null, locale: 'ja', consultee_withdrawn_at: null,
    created_at: new Date(now - (200 - n) * 3_600_000).toISOString(), escalated_at: new Date(now - 3_600_000).toISOString(), ...o,
  }
}
type Hidden = { region_code: string; indicators: string[]; subject_type: string }
// 伏せる相談 2 件(機微・18歳未満)の中身だけを変えられる DB
function buildDb(hidden: Hidden, visible: Row[] = [addCase(1), addCase(2, { region_code: 'JP-43' }), addCase(3, { indicators: ['1.2.1'] }), addCase(4, { subject_type: 'COMPANY', indicators: ['8.5.1'] })]) {
  db = {
    cases: [addCase(0, { ...hidden, is_sensitive: true }), ...visible, addCase(90, { ...hidden, is_minor: true })],
    offers: [], case_indicators: [], coordinator_nudges: [], municipalities: [],
    regions: [{ code: 'JP-43', name_local: '熊本県', name_en: 'Kumamoto' }, { code: 'JP-27', name_local: '大阪府', name_en: 'Osaka' }],
    organizations: [{ id: ORG, name: '団体', org_type: 'INTERMEDIARY', status: 'ACTIVE', vetting_status: 'APPROVED' }],
    organization_memberships: [{ user_id: ME, organization_id: ORG, status: 'ACTIVE', role: 'OWNER', coordinator_mail_enabled: true, users: { age_years: 40, age_base_date: '2026-01-01' } }],
    coordinator_contracts: [{ organization_id: ORG, status: 'ACTIVE', starts_on: '2020-01-01', ends_on: '2099-12-31', end_reason: null }],
    coordinator_teams: [
      { id: id(41), organization_id: ORG, name: null, nationwide: false, region_codes: ['JP-43'], municipality_code: null, issue_areas: ['PERSON:1'] },
      { id: id(42), organization_id: ORG, name: 'チーム', nationwide: false, region_codes: ['JP-13'], municipality_code: null, issue_areas: ['COMPANY:8'] },
    ],
    coordinator_team_members: [],
    users: [{ id: ME, auth_user_id: 'auth-me' }],
  }
}
const org = (o: Partial<Extract<SupporterFace, { kind: 'ORGANIZATION' }>> = {}): SupporterFace => ({ kind: 'ORGANIZATION', userId: ME, organizationId: ORG, organizationApproved: true, membershipActive: true, mfaVerified: false, ...o })

async function call(path: string, query = '', params: Record<string, string> = {}) {
  const route = (await import(join(process.cwd(), 'src/app/api', path, 'route.ts'))) as { GET: (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response> }
  const response = await route.GET(new Request(`https://example.invalid/api/${path}?${query}`, { headers: { Authorization: 'Bearer cron' } }), { params: Promise.resolve(params) })
  return { status: response.status, text: await response.text() }
}
async function get(path: string, query = '') {
  const { status, text } = await call(path, query)
  assert.equal(status, 200, text)
  return JSON.parse(text)
}
// 待っている時間は時計で変わるので、数字を落として比べる
const same = (v: unknown) => JSON.stringify(v).replace(/"waitingHours":\d+/g, '')

const WORLDS: Hidden[] = [
  { region_code: 'JP-43', indicators: ['1.2.1'], subject_type: 'PERSON' },
  { region_code: 'JP-13', indicators: ['8.5.1'], subject_type: 'COMPANY' },
  { region_code: 'JP-01', indicators: [], subject_type: 'COMMUNITY' },
]
const FIND = ['', 'subject=PERSON', 'subject=COMPANY', 'subject=COMMUNITY', 'subject=PERSON&category=1', 'subject=COMPANY&category=8', 'category=1', 'local=1', 'local=1&subject=PERSON&category=1', 'involvement=notOffered', 'offset=2', 'offset=50']
const COORDINATE = ['mine', 'region', 'area', 'all'].flatMap((scope) => ['', `&team=${id(42)}`, '&offset=1'].map((x) => `scope=${scope}${x}`))

async function answers(hidden: Hidden, as: SupporterFace) {
  const out: Record<string, string> = {}
  buildDb(hidden)
  face = as
  for (const q of FIND) out[`find ${q}`] = same(await get('support/cases', q))
  for (const q of COORDINATE) out[`coordinator ${q}`] = same(await get('support/coordinator', q))
  return out
}

test('2段階認証がまだなら、伏せた相談の分野・地域・種類が違っても、どの絞り込みの返事も変わらない', async () => {
  const first = await answers(WORLDS[0], org())
  for (const w of WORLDS.slice(1)) assert.deepEqual(await answers(w, org()), first)
  // 伏せた数は、どの絞り込みでも同じ 2 件。相談ごとの行は出さない
  for (const [q, text] of Object.entries(first)) {
    assert.match(text, /"lockedCount":2/, q)
    assert.ok(!text.includes(id(100)) && !text.includes('"locked":true'), q)
  }
  assert.match(first['coordinator scope=mine'], /"counts":\{"mine":2,"region":1,"area":1,"all":4\}/)
})

test('2段階認証をした人には、伏せていた相談も絞り込みと件数に入る(上のテストが空振りしていない)', async () => {
  const seen = await answers(WORLDS[0], org({ mfaVerified: true }))
  assert.notDeepEqual(await answers(WORLDS[1], org({ mfaVerified: true })), seen)
  assert.match(seen['find local=1&subject=PERSON&category=1'], /題0.*題90/)
  for (const [q, text] of Object.entries(seen)) assert.match(text, /"lockedCount":0/, q)
  assert.match(seen['coordinator scope=mine'], /"counts":\{"mine":4,"region":3,"area":3,"all":6\}/)
})

test('見えない団体には、続きがあるか・続きの位置からも、当てはまる相談の数が分からない', async () => {
  face = org({ organizationApproved: false })
  buildDb(WORLDS[0], Array.from({ length: 60 }, (_, i) => addCase(i + 1, { region_code: 'JP-43' })))
  for (const q of FIND.filter((x) => !x.includes('offset'))) {
    const { cases, lockedCount, hasMore, nextOffset } = await get('support/cases', q)
    assert.deepEqual([cases, lockedCount, hasMore, nextOffset], [[], 0, false, 0], q)
  }
  // 使える団体では、50 件ごとに続きが出る
  face = org()
  const page = await get('support/cases', 'local=1')
  assert.deepEqual([page.cases.length, page.hasMore, page.nextOffset, page.lockedCount], [50, true, 50, 2])
})

test('相談と申し出が DB の 1 回の上限(1,000 行)を超えても、並び・件数・関わりの絞り込みが欠けない', async () => {
  // 古い順に、当てはまらない相談 1,200 件。いちばん新しい 1 件だけが、社会課題も地域も合う
  const far = Array.from({ length: 1200 }, (_, i): Row => ({ ...addCase(i + 1), created_at: new Date(now - (5000 - i) * 3_600_000).toISOString() }))
  const best = addCase(1500, { title: 'いちばん合う', region_code: 'JP-43', indicators: ['1.2.1'], created_at: new Date(now).toISOString() })
  const hidden = Array.from({ length: 2100 }, (_, i) => addCase(i + 2000, { is_sensitive: true }))
  buildDb(WORLDS[0], [...far, best, ...hidden])
  db.cases = [...far, best, ...hidden]
  face = org()
  const all = await get('support/cases')
  assert.deepEqual([all.cases[0].title, all.lockedCount, all.hasMore], ['いちばん合う', 2100, true])
  const last = await get('support/cases', 'offset=1200')
  assert.deepEqual([last.cases.map((c: Row) => c.title), last.hasMore, last.nextOffset], [['題1200'], false, 1201])

  // 申し出 1,150 件: まだ申し出ていない相談は 51 件、関わっている相談は 1,150 件
  db.offers = far.slice(0, 1150).map((c, i) => ({ id: id(5000 + i), case_id: c.id, supporter_kind: 'ORGANIZATION', supporter_organization_id: ORG, status: 'PENDING' }))
  const rest = await get('support/cases', 'involvement=notOffered&offset=50')
  assert.deepEqual([rest.cases.map((c: Row) => c.title), rest.hasMore], [['題1200'], false])
  const mine = await get('support/cases', 'involvement=mine&offset=1100')
  assert.deepEqual([mine.cases.length, mine.cases[0].title, mine.cases[49].title, mine.hasMore, mine.lockedCount], [50, '題1101', '題1150', false, 0])
})

test('並べる上限(2,000 件)を超えたら、待っている時間が長い順に 2,000 件まで。絞ると、超えた分も出る', async () => {
  const many = Array.from({ length: 2300 }, (_, i): Row => ({ ...addCase(i + 1), created_at: new Date(now - (5000 - i) * 3_600_000).toISOString() }))
  many[2299] = { ...many[2299], subject_type: 'COMPANY', indicators: ['8.5.1'] }
  buildDb(WORLDS[0], many)
  db.cases = many
  face = org()
  const last = await get('support/cases', 'offset=1950')
  assert.deepEqual([last.cases.length, last.cases[49].title, last.hasMore], [50, '題2000', false])
  assert.deepEqual((await get('support/cases', 'subject=COMPANY')).cases.map((c: Row) => c.title), ['題2300'])
})

test('個人の支え手には、伏せた相談があることも返さない', async () => {
  face = { kind: 'INDIVIDUAL', userId: ME, profileActive: true }
  buildDb(WORLDS[1])
  const r = await get('support/cases')
  assert.deepEqual([r.cases.map((c: Row) => c.title), r.lockedCount], [['題4'], 0])
})

test('朝のメール: 認証アプリの登録がまだの人の件数は、伏せた相談の分野・地域で変わらない。全国の数だけを添える', async () => {
  const seen: unknown[] = []
  for (const w of WORLDS) {
    buildDb(w)
    factorsOf = {}
    await get('cron/coordinator-mail')
    seen.push([...mails.entries()])
  }
  assert.deepEqual(seen[1], seen[0])
  assert.deepEqual(seen[2], seen[0])
  assert.deepEqual((seen[0] as [string, Row[]][])[0][1], [{ organizationId: ORG, label: '団体', breakdown: true, fresh: { total: 2, region: 1, area: 1, both: 0 }, waiting: 2, locked: 2 }])
})

test('伏せた相談を 1 件ずつ出す所(詳細・関わっている相談・声がかかった相談)でも、種類・分野・地域が分からない', async () => {
  const read = async (hidden: Hidden, as: SupporterFace) => {
    buildDb(hidden)
    db.offers = [100, 190].map((n) => ({ case_id: id(n), supporter_kind: 'ORGANIZATION', supporter_organization_id: ORG, status: 'ACCEPTED' }))
    db.messages = []
    db.reply_waits = []
    face = as
    const detail = await call('support/cases/[id]', '', { id: id(100) })
    const involved = await get('support/involved')
    db.offers = []
    db.coordinator_nudges = [{ case_id: id(100), coordinator_organization_id: id(9), target_organization_id: ORG, message: '伝言', created_at: '2026-12-28', 'cases.status': 'OPEN' }]
    const { nudges } = await get('support/nudges')
    assert.deepEqual([detail.status, involved.cases.length, nudges.length], [200, 2, 1])
    return { text: same([JSON.parse(detail.text), involved, nudges]), subjects: [JSON.parse(detail.text).case, ...involved.cases, nudges[0].item].map((c: Row) => c.subjectType) }
  }
  const first = await read(WORLDS[0], org())
  assert.deepEqual(first.subjects, [null, null, null, null])
  for (const w of WORLDS.slice(1)) assert.deepEqual(await read(w, org()), first)
})

test('集計と CSV: 2段階認証がまだなら何も返さない。した人には、伏せる相談も含めた正しい数を返す', async () => {
  const visible = Array.from({ length: 4 }, (_, i) => addCase(i + 1, { region_code: 'JP-43', indicators: ['1.2.1'] }))
  buildDb(WORLDS[0], visible)
  db.audit_logs = []
  for (const query of ['', 'range=mine', 'format=csv', 'block=kyushu', 'subject=COMPANY']) {
    face = org()
    assert.deepEqual(await call('support/coordinator/stats', query), { status: 403, text: '{"code":"MFA_REQUIRED"}' }, query)
  }
  assert.equal(db.audit_logs.length, 0)
  const seen = async () => {
    const stats = await get('support/coordinator/stats')
    const { status, text } = await call('support/coordinator/stats', 'format=csv')
    return [stats.summary.total, stats.rows.find((r: Row) => r.goal === 1).nation.count, status, /九州・沖縄,個人,[^,]+,6,/.test(text)]
  }
  face = org({ mfaVerified: true })
  assert.deepEqual(await seen(), [6, 6, 200, true])
  assert.equal(db.audit_logs.length, 1)
  // 2段階認証を求めない設定の環境では、これまでどおり
  process.env.REQUIRE_MFA_FOR_SENSITIVE = 'false'
  face = org()
  const relaxed = await seen()
  delete process.env.REQUIRE_MFA_FOR_SENSITIVE
  assert.deepEqual(relaxed, [6, 6, 200, true])
})

const morning = async (userId = ME) => {
  mails = new Map()
  authReads = []
  await get('cron/coordinator-mail')
  const sections = mails.get(userId)
  return sections ? { section: sections[0], text: buildCoordinatorMorningEmail('ja', sections, 'https://app.example')!.text } : null
}
const LOCKED_LINE = /2段階認証|認証アプリ|機微|18歳未満/

test('朝のメール: 登録を済ませた人には、伏せる相談も担当の件数に入れ、含まれていることは書かない', async () => {
  buildDb(WORLDS[0])
  factorsOf = { 'auth-me': TOTP }
  const mail = (await morning())!
  assert.deepEqual([mail.section.fresh, mail.section.waiting, mail.section.locked], [{ total: 4, region: 3, area: 3, both: 2 }, 4, 0])
  assert.match(mail.text, /新しい相談 4 件/)
  assert.doesNotMatch(mail.text, LOCKED_LINE)
})

test('朝のメール: 登録がまだ・確認の途中・ほかの方法だけ・読めなかった人には、見せてよい相談だけを数える', async () => {
  const quiet = console.error
  console.error = () => undefined
  for (const factors of [undefined, [], [{ factor_type: 'totp', status: 'unverified' }], [{ factor_type: 'phone', status: 'verified' }], 'ERROR', 'THROW'] as (Factors | 'ERROR' | 'THROW')[]) {
    buildDb(WORLDS[0])
    factorsOf = { 'auth-me': factors }
    const mail = (await morning())!
    assert.deepEqual([mail.section.fresh.total, mail.section.waiting, mail.section.locked], [2, 2, 2], JSON.stringify(factors))
    assert.match(mail.text, /2段階認証をすると見られる相談が、全国で 2 件あります/)
  }
  console.error = quiet
  assert.equal(hasAuthenticator(TOTP), true)
  assert.equal(hasAuthenticator(null), false)
})

test('朝のメール: 担当に加わったのが伏せる相談だけの日も、登録を済ませた人には届く', async () => {
  buildDb(WORLDS[0], [addCase(1)])
  factorsOf = { 'auth-me': TOTP }
  const mail = (await morning())!
  assert.equal(mail.section.fresh.total, 2)
  assert.doesNotMatch(mail.text, LOCKED_LINE)
  factorsOf = {}
  assert.equal(await morning(), null)
})

test('朝のメール: 1 人の登録を読めなくても、ほかの人には決まりどおりに届く。受け取らない人の登録は読まない', async () => {
  const OTHER = id(5), CHILD = id(6), OFF = id(7)
  const quiet = console.error
  console.error = () => undefined
  buildDb(WORLDS[0])
  const [me] = db.organization_memberships
  db.organization_memberships.push({ ...me, user_id: OTHER }, { ...me, user_id: CHILD, users: { age_years: 15, age_base_date: '2026-12-01' } }, { ...me, user_id: OFF, coordinator_mail_enabled: false })
  db.users.push({ id: OTHER, auth_user_id: 'auth-other' }, { id: CHILD, auth_user_id: 'auth-child' }, { id: OFF, auth_user_id: 'auth-off' })
  factorsOf = { 'auth-me': 'THROW', 'auth-other': TOTP, 'auth-child': TOTP, 'auth-off': TOTP }
  assert.equal((await morning())!.section.fresh.total, 2)
  assert.deepEqual([[...mails.keys()].sort(), mails.get(OTHER)![0].fresh.total], [[ME, OTHER], 4])
  assert.deepEqual(authReads.sort(), ['auth-me', 'auth-other'])
  console.error = quiet
  // 伏せる相談がない日は、だれの登録も読まない
  db.cases = db.cases.filter((c) => !c.is_sensitive && !c.is_minor)
  await morning()
  assert.deepEqual(authReads, [])
})

test('visibleCases: 中身を見せてよい相談と、伏せた数だけに分ける', () => {
  const c = (o: Partial<CaseForVisibility>): CaseForVisibility => ({ status: 'OPEN', visibility: 'LISTED', subject_type: 'PERSON', subject_organization_id: null, owner_user_id: OWNER, assignee_user_id: OWNER, is_sensitive: false, is_minor: false, consultee_withdrawn_at: null, ...o })
  const open = c({})
  const cases = [open, c({ is_sensitive: true }), c({ is_minor: true }), c({ owner_user_id: ME, is_sensitive: true }), c({ is_sensitive: true, consultee_withdrawn_at: '2026-12-25' }), c({ status: 'CLOSED' })]
  assert.deepEqual(visibleCases(cases, org(), { requireMfaForSensitive: true }), { open: [open], lockedCount: 2 })
  assert.equal(visibleCases(cases, org(), { requireMfaForSensitive: false }).lockedCount, 0)
  assert.equal(visibleCases(cases, org({ mfaVerified: true }), { requireMfaForSensitive: true }).open.length, 3)
  // 契約が終わった団体は、受け持っている支援中の相談だけ
  const matched = c({ status: 'MATCHED', visibility: 'UNLISTED' })
  const over = org({ organizationApproved: false, keepsOngoing: true })
  assert.deepEqual(visibleCases([matched, open], over, { requireMfaForSensitive: true, offerOf: (x) => ({ involved: x === matched, supporting: x === matched }) }), { open: [matched], lockedCount: 0 })
})
