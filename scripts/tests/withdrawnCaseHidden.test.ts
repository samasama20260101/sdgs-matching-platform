// 相談者が退会した相談の中身を、運営のほかの誰にも返さない・AI に送らない(#224、2026-12-25)。実行: npm run test:units
// 退会しても題・本文・地域などは DB に残るので、返さないことはアプリが守る(やりとりは DB から消えるが、消えていなくても返さないことを見る)。3 つを見る。
//   1. 判定(src/lib/domain/visibility.ts)が、どの立場・どの状態でも中身を見せない
//   2. 本物の API を、DB と AI だけ偽物にして呼び、返事のどこにも中身が出ない(印のない同じ相談では出ることも見て、空振りを防ぐ)
//   3. 中身のある表を読むファイルが増えたら知らせる
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { consulteeWithdrew, offerBlock, proxyCaseAccess, supporterCaseAccess, type CaseForVisibility, type SupporterFace } from '../../src/lib/domain/visibility'
import { HANDOVER_CODE_LENGTH } from '../../src/lib/domain/handover'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

// 経過を書く入口(src/lib/caseOutcomeOpen.ts)は、開けている環境で見る
process.env.CASE_OUTCOME_OPEN = 'true'

const STATUSES = ['OPEN', 'MATCHED', 'RESOLVED', 'CLOSED', 'CANCELLED'] as const
const GONE_AT = '2026-12-25T00:00:00Z'

// ---------------------------------------------------------------------------
// 1. 判定
// ---------------------------------------------------------------------------
test('退会した相談は、どの立場・状態でも FULL にも LOCKED にもならない', () => {
  const org = { kind: 'ORGANIZATION', userId: 'staff', organizationId: 'npo', organizationApproved: true, membershipActive: true, mfaVerified: true } satisfies SupporterFace
  const faces: SupporterFace[] = [
    org, { ...org, mfaVerified: false }, { ...org, organizationApproved: false, keepsOngoing: true }, { ...org, organizationApproved: false },
    { kind: 'INDIVIDUAL', userId: 'helper', profileActive: true },
  ]
  let withdrawn = 0
  for (const face of faces) for (const status of STATUSES) for (const subject of ['PERSON', 'COMPANY'] as const) for (const sensitive of [false, true]) for (const involved of [false, true]) {
    const c: CaseForVisibility = {
      status, visibility: 'LISTED', subject_type: subject, subject_organization_id: subject === 'COMPANY' ? 'corp' : null,
      owner_user_id: 'owner', assignee_user_id: 'owner', is_sensitive: sensitive, is_minor: false, consultee_withdrawn_at: GONE_AT,
    }
    const access = supporterCaseAccess(c, face, { involved, supporting: involved, requireMfaForSensitive: true })
    assert.ok(access === 'NONE' || access === 'WITHDRAWN', `${face.kind} ${status} ${subject}: ${access}`)
    if (access === 'WITHDRAWN') withdrawn += 1
    assert.notEqual(offerBlock(c, face, { alreadyOffered: false, phoneVerified: true, requireMfaForSensitive: true }), null)
    if (face.kind === 'ORGANIZATION') assert.equal(proxyCaseAccess(c, face, { canSupportNow: true, supporterConsent: true, requireMfaForSensitive: true }), 'NONE')
  }
  assert.ok(withdrawn > 0, '関わっていた支え手には「相談者が退会しました」と出す')
  assert.equal(consulteeWithdrew({ consultee_withdrawn_at: null }), false)
})

// ---------------------------------------------------------------------------
// 2. 本物の API
// ---------------------------------------------------------------------------
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CASE = id(1), OFFER = id(2), ENTRY = id(3), OFFER_B = id(4)
const ORG = { chosen: id(11), proxy: id(12), coordinator: id(13), corp: id(14), nudged: id(15), pending: id(16) }
const USER = { chosen: id(21), proxy: id(22), coordinator: id(23), corp: id(24), nudged: id(25), pending: id(26), individual: id(27), consultee: id(28) }
// 返事に出てはいけないもの。文にはすべて「ひみつ」を入れ、分類と地域は番号でも探す
const SECRETS = ['ひみつ', 'JP-43', '431010', '1.2.1', '家賃']

type Row = Record<string, unknown>
let db: Record<string, Row[]> = {}
let writes: string[] = []
let updates: { table: string; values: Row }[] = []
let inserts: { table: string; values: Row }[] = []
// DB の trigger が、同時に退会した相談への書き込みを飛ばしたときの形(行が返らない)
let writesSkipped = false
let opsNotices = 0
let withdrawArgs: Record<string, unknown> | null = null
let aiCalls = 0

function buildDb(o: { status: string; subject: 'PERSON' | 'COMPANY'; proxy: boolean; withdrawn: boolean }) {
  const c = {
    id: CASE, display_id: 'C-1', subject_type: o.subject, subject_organization_id: o.subject === 'COMPANY' ? ORG.corp : null,
    owner_user_id: o.proxy ? null : USER.consultee, assignee_user_id: o.proxy ? USER.proxy : USER.consultee, proxy_organization_id: o.proxy ? ORG.proxy : null,
    title: 'ひみつの題', description_free: 'ひみつの本文', status: o.status, visibility: 'LISTED', urgency: 'High',
    intake_qna: { version: 4, indicators: ['1.2.1'], indicator_texts: ['家賃'], since: 'ひみつの時期', wish: 'ひみつの望み' }, indicators: ['1.2.1'],
    ai_sdg_suggestion: null, sensitive_reasons: [], is_sensitive: false, is_minor: false, affected_population: 1,
    region_country: 'JP', region_code: 'JP-43', municipality_code: '431010', locale: 'ja', entry_code: 'ひみつの店', suggestions_generated_at: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', escalated_at: '2026-12-02T00:00:00Z', started_at: null, resolved_at: null, supporter_resolved_at: null,
    consultee_withdrawn_at: o.withdrawn ? GONE_AT : null, cancel_reason: 'NO_REPLY', cancel_reason_note: 'ひみつの取り消し',
  }
  const orgRow = (key: keyof typeof ORG, extra: Row = {}) => ({
    id: ORG[key], name: `団体${key}`, org_type: 'NPO', vetting_status: 'APPROVED', status: 'ACTIVE', application: { purpose: 'SUPPORT' },
    region_country: 'JP', prefecture: null, issue_areas: [], created_at: '2026-01-01T00:00:00Z', ...extra,
  })
  const organizations: Row[] = [orgRow('chosen'), orgRow('proxy'), orgRow('coordinator', { org_type: 'INTERMEDIARY' }), orgRow('nudged'), orgRow('pending'),
    // 退会で閉じた会社。止められていた人が、あとで戻ってもメンバーの行は残っている
    orgRow('corp', { application: { purpose: 'CONSULT' }, vetting_status: 'NOT_APPLIED', status: o.withdrawn ? 'ARCHIVED' : 'ACTIVE' })]
  const users = Object.entries(USER).map(([key, userId]): Row => ({
    id: userId, auth_user_id: userId, role: 'PERSON', is_suspended: false, locale: 'ja', display_name: `人${key}`, age_years: 40, age_base_date: '2026-01-01',
    translate_consent_at: '2026-12-01T00:00:00Z', withdrawn_at: null,
    user_consents: [['TERMS', CURRENT_TERMS_VERSION], ['PRIVACY', CURRENT_PRIVACY_VERSION], ['SUPPORTER_TERMS', CURRENT_SUPPORTER_TERMS_VERSION]].map(([document, version]) => ({ document, version })),
  }))
  const memberships = (Object.keys(ORG) as (keyof typeof ORG)[]).map((key): Row => ({
    id: `m-${key}`, organization_id: ORG[key], user_id: USER[key], role: 'OWNER', status: 'ACTIVE', joined_at: '2026-01-01T00:00:00Z',
    organizations: organizations.find((x) => x.id === ORG[key]), users: users.find((x) => x.id === USER[key]),
  }))
  const offer = (offerId: string, key: 'chosen' | 'pending', status: string): Row => ({
    id: offerId, case_id: CASE, supporter_kind: 'ORGANIZATION', supporter_user_id: USER[key], supporter_organization_id: ORG[key], created_by_user_id: USER[key],
    status, accepted_order: status === 'ACCEPTED' ? 1 : null, message: 'ひみつの申し出', invited_by_offer_id: null, created_at: '2026-12-01T00:00:00Z',
  })
  const entry = { id: ENTRY, kind: 'ORGANIZATION', name: 'ひみつの提案団体', phone: null, website_url: null, consult_channels: [], service_codes: ['JP-43'], verification_status: 'VERIFIED', claim_status: 'UNCLAIMED' }
  db = {
    cases: [c], users, organizations, organization_memberships: memberships,
    supporter_profiles: [{ user_id: USER.individual, real_name: '個人の支え手', phone_verified_at: '2026-01-01', status: 'ACTIVE', region_country: 'JP', region_code: null, skill_areas: [] }],
    offers: [offer(OFFER, 'chosen', 'ACCEPTED'), offer(OFFER_B, 'pending', 'PENDING'),
      { ...offer(id(5), 'chosen', 'ACCEPTED'), supporter_kind: 'INDIVIDUAL', supporter_user_id: USER.individual, supporter_organization_id: null, accepted_order: 2 }],
    messages: [{ id: id(31), case_id: CASE, sender_user_id: USER.consultee, content: 'ひみつのやりとり', message_type: 'USER', sender_role_snapshot: 'CONSULTEE', sender_display_name_snapshot: 'ひみつの呼び名', original_language: 'es', created_at: '2026-12-03T00:00:00Z' }],
    message_translations: [{ message_id: id(31), language: 'ja', content: 'ひみつの訳' }],
    case_addenda: [{ id: id(32), case_id: CASE, kind: 'ADDENDUM', seq: 1, body: 'ひみつの書き足し', created_at: '2026-12-01T00:00:00Z' }, { id: id(33), case_id: CASE, kind: 'OUTCOME', seq: 4, body: 'ひみつの経過', created_at: '2026-12-04T00:00:00Z' }],
    case_translations: [{ case_id: CASE, language: 'en', title: 'ひみつ', description: 'ひみつ' }],
    case_suggestions: [{ case_id: CASE, rank: 1, reason: 'ひみつの理由', method: 'AI', entry }],
    case_referrals: [{ case_id: CASE, status: 'CONSENTED', directory_entry_id: ENTRY, directory_entries: entry }],
    case_indicators: [{ case_id: CASE, indicator_code: '1.2.1', source: 'AI', status: 'PROPOSED', reason: 'ひみつの分類の理由' }],
    coordinator_nudges: [{ case_id: CASE, coordinator_organization_id: ORG.coordinator, target_organization_id: ORG.nudged, message: 'ひみつの声かけ', created_at: '2026-12-03T00:00:00Z', cases: c }],
    coordinator_contracts: [{ organization_id: ORG.coordinator, status: 'ACTIVE', starts_on: '2020-01-01', ends_on: '2099-12-31', end_reason: null }],
    coordinator_teams: [{ id: id(41), organization_id: ORG.coordinator, name: null, nationwide: true, region_codes: [], municipality_code: null, issue_areas: [] }],
    regions: [{ code: 'JP-43', name_local: 'ひみつの県', name_en: 'ひみつ' }],
    directory_entries: [{ ...entry, visibility: 'PUBLIC' }],
  }
  writes = []
  updates = []
  inserts = []
  writesSkipped = false
  opsNotices = 0
  withdrawArgs = null
  aiCalls = 0
}

// PostgREST の代わり。絞り込みは eq・in・is だけを効かせ、読めない条件は無視して多めに返す(漏れを見つけやすい側)。列は選ばず行ごと返す
const at = (row: Row, path: string) => path.split('.').reduce<unknown>((v, k) => (v as Row | undefined)?.[k], row)
class Query {
  private filters: ((r: Row) => boolean)[] = []
  private one = false
  private write = false
  constructor(private table: string) {}
  select() { return this }
  eq(k: string, v: unknown) { this.filters.push((r) => at(r, k) === undefined || at(r, k) === v); return this }
  in(k: string, v: unknown[]) { this.filters.push((r) => at(r, k) === undefined || v.includes(at(r, k))); return this }
  is(k: string, v: unknown) { this.filters.push((r) => at(r, k) === undefined || at(r, k) === v); return this }
  neq() { return this } not() { return this } or() { return this } gt() { return this } gte() { return this } lt() { return this } lte() { return this }
  order() { return this } limit() { return this } range() { return this }
  single() { this.one = true; return this }
  maybeSingle() { this.one = true; return this }
  private writing(kind: string) { this.write = true; writes.push(`${kind} ${this.table}`); return this }
  insert(values: Row) { inserts.push({ table: this.table, values }); return this.writing('insert') }
  upsert() { return this.writing('upsert') }
  update(values: Row) { updates.push({ table: this.table, values }); return this.writing('update') }
  delete() { return this.writing('delete') }
  then(resolve: (v: { data: unknown; count: number; error: null }) => unknown) {
    const rows = this.write ? (writesSkipped ? [] : [{ id: id(99) }]) : (db[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)))
    return Promise.resolve({ data: this.one ? rows[0] ?? null : rows, count: rows.length, error: null }).then(resolve)
  }
}
const supabaseAdmin = {
  from: (table: string) => new Query(table),
  rpc: async (name: string, args: Record<string, unknown>) => ({
    data: name === 'withdraw_person' ? { ok: Boolean(withdrawArgs = args) } : name === 'hit_rate_limit' ? true : name === 'case_last_messages' ? db.messages.filter((m) => (args.p_case_ids as string[]).includes(m.case_id as string)) : [],
    error: null,
  }),
  auth: { admin: { deleteUser: async () => ({ error: null }) }, getUser: async (token: string) => ({ data: { user: { id: JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()).sub } }, error: null }) },
}
const STUBS: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin },
  '@/lib/server/opsNotify': { notifyOps: async () => { opsNotices += 1 } },
  '@/lib/ai/client': {
    isAiConfigured: () => true, isEmbeddingConfigured: () => false, generateEmbeddings: async () => ({ ok: false }),
    generateJson: async () => { aiCalls += 1; return { ok: false, code: 'REQUEST_FAILED' } },
  },
}
type Loader = { _load: (request: string, parent: unknown, isMain: boolean) => unknown }
const loader = Module as unknown as Loader
const load = loader._load
loader._load = function (request, parent, isMain) {
  const stub = Object.keys(STUBS).find((k) => request === k || (k.startsWith('@/') && request.replace(/\.ts$/, '').endsWith(`/src/${k.slice(2)}`)))
  if (stub) return STUBS[stub]
  const loaded = load.call(this, request, parent, isMain)
  return request === 'next/server' ? { ...(loaded as object), after: () => undefined } : loaded
}

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>
async function call(path: string, method: string, as: keyof typeof USER, o: { query?: string; json?: unknown; aal?: 'aal1' } = {}) {
  const route = (await import(join(process.cwd(), 'src/app/api', path, 'route.ts'))) as Record<string, Handler>
  const token = `x.${Buffer.from(JSON.stringify({ sub: USER[as], aal: o.aal ?? 'aal2' })).toString('base64')}.y`
  const request = new Request(`https://example.invalid/api/${path}?${o.query ?? ''}`, { method, headers: { Authorization: `Bearer ${token}` }, body: o.json === undefined ? undefined : JSON.stringify(o.json) })
  const response = await route[method](request, { params: Promise.resolve({ id: CASE, offerId: OFFER_B, code: '1.2.1' }) })
  return { status: response.status, text: await response.text() }
}
const orgFace = (key: keyof typeof ORG) => `org:${ORG[key]}`
const VIEWERS: { as: keyof typeof USER; face: string }[] = [
  ...(['chosen', 'pending', 'proxy', 'coordinator', 'nudged'] as const).map((key) => ({ as: key, face: orgFace(key) })),
  { as: 'individual', face: 'individual' },
]

test('支え手・団体のメンバー・コーディネーター・代理の団体・閉じた会社の人に、退会した相談の中身を返さない', async () => {
  mock.method(console, 'error', () => undefined)
  let answers = 0
  const check = (name: string, r: { status: number; text: string }) => {
    answers += 1
    assert.notEqual(r.status, 500, `${name}: ${r.text}`)
    for (const s of SECRETS) assert.ok(!r.text.includes(s), `${name} が「${s}」を返した: ${r.text.slice(0, 400)}`)
  }
  for (const status of STATUSES) for (const kind of [{ subject: 'PERSON', proxy: false }, { subject: 'PERSON', proxy: true }, { subject: 'COMPANY', proxy: false }] as const) {
    const label = `${status} ${kind.subject}${kind.proxy ? '(代理)' : ''}`
    const reset = () => buildDb({ status, ...kind, withdrawn: true })
    for (const { as, face } of [...VIEWERS, { as: 'corp' as const, face: orgFace('corp') }]) {
      reset()
      const query = `face=${face}&lang=ja&scope=all&involvement=all`
      const get = async (path: string) => check(`${label} ${as} GET ${path}`, await call(path, 'GET', as, { query }))
      for (const path of ['cases', 'cases/[id]', 'cases/[id]/messages', 'cases/[id]/referrals', 'support/cases', 'support/cases/[id]', 'support/involved', 'support/nudges', 'support/contributions', 'support/coordinator', 'support/coordinator/cases/[id]']) await get(path)
      // 相談を動かす口。中身を返さないうえに、書き込みも AI もしない
      const post = async (path: string, json: unknown, method = 'POST') => {
        const r = await call(path, method, as, { query, json })
        check(`${label} ${as} ${method} ${path}`, r)
        assert.ok(r.status >= 400, `${label} ${as} ${method} ${path} が通った`)
      }
      await post('cases/[id]/messages', { content: 'こんにちは' })
      await post('cases/[id]/messages/translate', { lang: 'ja' })
      await post('cases/[id]/addenda', { body: '書き足し' })
      await post('cases/[id]/actions', { action: 'cancel', reason: 'OTHER', note: '取り消します' })
      await post('cases/[id]/actions', { action: 'confirmResolved', outcome: '経過' })
      await post('cases/[id]/actions', { action: 'outcome', outcome: '経過' })
      await post('cases/[id]/referrals', { entryId: ENTRY })
      await post('cases/[id]/offers/[offerId]', { action: 'accept' })
      await post('support/cases/[id]/offer', { face, message: '手伝います' })
      await post('support/cases/[id]/offer', { face, reason: 'やめます' }, 'DELETE')
      await post('support/cases/[id]/invite', { face, targetOrganizationId: ORG.nudged, message: '一緒に' })
      await post('support/cases/[id]/member', { face, memberUserId: USER.nudged }, 'PATCH')
      await post('support/cases/[id]/report', { face })
      await post('support/coordinator/cases/[id]/nudge', { face, organizationId: ORG.nudged, message: null })
      await post('support/coordinator/cases/[id]/recruit', { face, entryId: ENTRY })
      assert.deepEqual(writes, [], `${label} ${as}`)
      assert.equal(aiCalls, 0, `${label} ${as}: AI に送った`)
    }
  }
  assert.equal(answers, 5 * 3 * 7 * 26)
})

test('関わっていた支え手には、退会したことだけを返す', async () => {
  buildDb({ status: 'RESOLVED', subject: 'PERSON', proxy: false, withdrawn: true })
  const query = `face=${orgFace('chosen')}`
  const detail = JSON.parse((await call('support/cases/[id]', 'GET', 'chosen', { query })).text)
  assert.deepEqual(Object.keys(detail).sort(), ['case', 'locked'])
  assert.deepEqual([detail.locked, detail.case.consulteeWithdrawn, detail.case.title, detail.case.canOffer, detail.case.offersCount], [false, true, null, false, 0])
  const [row] = JSON.parse((await call('support/involved', 'GET', 'chosen', { query })).text).cases
  assert.deepEqual([row.consulteeWithdrawn, row.title, row.lastMessage], [true, null, null])
})

test('印のない同じ相談では中身が返る(上のテストが空振りしていない)', async () => {
  const has = async (path: string, as: keyof typeof USER, secret: string, query = `face=${orgFace(as as keyof typeof ORG)}&lang=ja&scope=all`) => {
    const r = await call(path, 'GET', as, { query })
    assert.ok(r.text.includes(secret), `${path} ${as}: ${r.status} ${r.text.slice(0, 300)}`)
  }
  buildDb({ status: 'MATCHED', subject: 'PERSON', proxy: false, withdrawn: false })
  for (const secret of ['ひみつの本文', 'ひみつの書き足し', 'ひみつの望み', 'ひみつの申し出', '1.2.1', 'JP-43']) await has('support/cases/[id]', 'chosen', secret)
  await has('support/involved', 'chosen', 'ひみつのやりとり')
  await has('cases/[id]/messages', 'chosen', 'ひみつの訳')
  buildDb({ status: 'MATCHED', subject: 'COMPANY', proxy: false, withdrawn: false })
  await has('support/cases/[id]', 'individual', 'ひみつの本文', 'face=individual')
  await has('cases', 'corp', 'ひみつの題')
  await has('cases/[id]', 'corp', 'ひみつの本文')
  buildDb({ status: 'OPEN', subject: 'PERSON', proxy: true, withdrawn: false })
  await has('cases/[id]', 'proxy', 'ひみつの本文')
  await has('cases/[id]/referrals', 'proxy', 'ひみつの理由')
  await has('support/nudges', 'nudged', 'ひみつの声かけ')
  await has('support/coordinator/cases/[id]', 'coordinator', 'ひみつの提案団体')
  await has('support/coordinator', 'coordinator', 'ひみつの題')
  db.offers = []
  await has('support/coordinator', 'coordinator', 'ひみつの県')
  await has('support/cases', 'pending', 'ひみつの題')
})

test('解決のあとの経過は、相談者・選ばれた支え手にだけ返す。声をかけられた人・選ばれなかった支え手・コーディネーター・一覧には返さない', async () => {
  const PATHS = ['cases', 'cases/[id]', 'cases/[id]/messages', 'cases/[id]/referrals', 'support/cases', 'support/cases/[id]', 'support/involved', 'support/nudges', 'support/contributions', 'support/coordinator', 'support/coordinator/cases/[id]']
  for (const subject of ['PERSON', 'COMPANY'] as const) {
    const seen: string[] = []
    for (const { as, face } of [...VIEWERS, { as: 'corp' as const, face: orgFace('corp') }, { as: 'consultee' as const, face: '' }]) {
      buildDb({ status: 'RESOLVED', subject, proxy: false, withdrawn: false })
      for (const path of PATHS) if ((await call(path, 'GET', as, { query: `face=${face}&lang=ja&scope=all&involvement=all` })).text.includes('ひみつの経過')) seen.push(`${as} ${path}`)
    }
    assert.deepEqual(seen, subject === 'PERSON' ? ['chosen support/cases/[id]', 'consultee cases/[id]'] : ['chosen support/cases/[id]', 'individual support/cases/[id]', 'corp cases/[id]'])
  }
  // 機微な相談は、2段階認証を通っていない支え手には返さない
  buildDb({ status: 'RESOLVED', subject: 'PERSON', proxy: false, withdrawn: false })
  db.cases[0].is_sensitive = true
  const locked = await call('support/cases/[id]', 'GET', 'chosen', { query: `face=${orgFace('chosen')}`, aal: 'aal1' })
  assert.deepEqual([JSON.parse(locked.text).locked, locked.text.includes('ひみつ')], [true, false])
})

// 取り消した理由(#241)は、退会していない相談でも、運営のほかには返さない。偽の DB は列を選ばず行ごと返すので、行をそのまま返す API があればここで分かる
test('取り消した理由を、支え手・コーディネーター・相談者の API が返さない', async () => {
  let answered = 0
  for (const status of STATUSES) for (const kind of [{ subject: 'PERSON', proxy: false }, { subject: 'PERSON', proxy: true }, { subject: 'COMPANY', proxy: false }] as const) {
    for (const { as, face } of [...VIEWERS, { as: 'corp' as const, face: orgFace('corp') }, { as: 'consultee' as const, face: '' }]) {
      buildDb({ status, ...kind, withdrawn: false })
      for (const path of ['cases', 'cases/[id]', 'cases/[id]/messages', 'cases/[id]/referrals', 'support/cases', 'support/cases/[id]', 'support/involved', 'support/nudges', 'support/contributions', 'support/coordinator', 'support/coordinator/cases/[id]']) {
        const r = await call(path, 'GET', as, { query: `face=${face}&lang=ja&scope=all&involvement=all` })
        if (r.status === 200) answered += 1
        for (const s of ['ひみつの取り消し', 'NO_REPLY', 'cancel_reason', 'cancelReason']) assert.ok(!r.text.includes(s), `${status} ${as} ${path} が「${s}」を返した`)
      }
    }
  }
  assert.ok(answered > 100, `空振り: ${answered}`)
})

test('相談の取り消しは、理由を選んでいないと断る。支え手への知らせに理由を入れない', async () => {
  const cancel = (json: Row) => {
    buildDb({ status: 'MATCHED', subject: 'PERSON', proxy: false, withdrawn: false })
    return call('cases/[id]/actions', 'POST', 'consultee', { json: { action: 'cancel', ...json } })
  }
  for (const json of [{}, { reason: null }, { reason: 'BECAUSE' }, { reason: ['OTHER'] }, { note: '書いただけ' }, { reason: 'OTHER', note: 'あ'.repeat(501) }, { reason: 'OTHER', note: 1 }]) {
    const r = await cancel(json)
    assert.deepEqual([r.status, JSON.parse(r.text).code], [400, 'CANCEL_REASON_REQUIRED'], JSON.stringify(json))
    assert.deepEqual(writes, [])
  }
  // 理由を聞く前の版の画面からは、読み直しを頼む
  assert.match(JSON.parse((await cancel({})).text).error, /読み直して/)
  for (const [note, saved] of [[undefined, null], ['  ', null], [' ほかの窓口で決まりました ', 'ほかの窓口で決まりました']] as const) {
    const r = await cancel({ reason: 'SOLVED_ELSEWHERE', note })
    assert.deepEqual([r.status, r.text], [200, '{"ok":true}'])
    const { status, cancel_reason, cancel_reason_note } = updates.find((u) => u.table === 'cases')!.values
    assert.deepEqual([status, cancel_reason, cancel_reason_note], ['CANCELLED', 'SOLVED_ELSEWHERE', saved])
    const [notice] = inserts.filter((i) => i.table === 'messages')
    assert.deepEqual(notice.values.content, '{"key":"cancelled","params":{}}')
  }
  // ほかの操作は、理由なしで通る
  buildDb({ status: 'RESOLVED', subject: 'PERSON', proxy: false, withdrawn: false })
  const thanks = await call('cases/[id]/actions', 'POST', 'consultee', { json: { action: 'thanks', thanks: ['quick_response'] } })
  assert.equal(thanks.status, 200, thanks.text)
})

test('つなぎ先に伝えてよいと答えるのと退会が重なったら、運営に知らせない・引き継ぎは受け付けない', async () => {
  for (const skipped of [true, false]) {
    buildDb({ status: 'OPEN', subject: 'PERSON', proxy: false, withdrawn: false })
    writesSkipped = skipped
    db.case_referrals = []
    const referral = await call('cases/[id]/referrals', 'POST', 'consultee', { json: { entryId: ENTRY } })
    assert.deepEqual([referral.status, opsNotices], skipped ? [404, 0] : [200, 1])
    db.case_handover_codes = [{ id: id(51), case_id: CASE, expires_at: '2099-01-01T00:00:00Z', used_at: null, failed_attempts: 0 }]
    writes = []
    const handover = await call('handover', 'POST', 'consultee', { json: { code: 'A'.repeat(HANDOVER_CODE_LENGTH) } })
    assert.equal(handover.status, skipped ? 404 : 200, handover.text)
    assert.equal(writes.includes('update case_handover_codes'), !skipped)
  }
})

test('退会の API: 未同意・「相談の内容も消す」を選んだ・選ばない、の 3 通りで、DB に消すものを伝える', async () => {
  for (const [agreed, eraseContents, contents, records] of [[true, false, false, false], [true, true, true, false], [false, false, true, true], [false, true, true, true]]) {
    buildDb({ status: 'OPEN', subject: 'PERSON', proxy: false, withdrawn: false })
    const me = db.users.find((u) => u.id === USER.consultee)!
    if (!agreed) me.user_consents = [{ document: 'TERMS', version: '2026-01-01' }, { document: 'PRIVACY', version: '2026-01-01' }]
    const preview = JSON.parse((await call('me/withdraw', 'GET', 'consultee')).text)
    assert.deepEqual([preview.eraseAll, preview.consultations], [!agreed, 1])
    const r = await call('me/withdraw', 'POST', 'consultee', { json: { confirm: true, eraseContents } })
    assert.equal(r.status, 200, r.text)
    assert.deepEqual([withdrawArgs?.p_erase_contents, withdrawArgs?.p_erase_records], [contents, records])
  }
  // 選んだかどうかが分からない・boolean でないときは断る(LINE に入り直す前の口も)
  for (const eraseContents of [undefined, null, 'true', 1]) {
    buildDb({ status: 'OPEN', subject: 'PERSON', proxy: false, withdrawn: false })
    assert.equal((await call('me/withdraw', 'POST', 'consultee', { json: { confirm: true, eraseContents } })).status, 400)
    assert.equal((await call('me/line/reauth', 'POST', 'consultee', { json: { action: 'withdraw', eraseContents } })).status, 400)
    assert.equal(withdrawArgs, null)
  }
})

test('コーディネーターの一覧と朝のメールの件数に、退会した相談を入れない', async () => {
  const { unmatchedCases } = (await import(join(process.cwd(), 'src/lib/server/coordinator.ts'))) as { unmatchedCases: () => Promise<unknown[]> }
  for (const withdrawn of [true, false]) {
    buildDb({ status: 'OPEN', subject: 'PERSON', proxy: false, withdrawn })
    db.offers = []
    assert.equal((await unmatchedCases()).length, withdrawn ? 0 : 1)
  }
})

test('退会した相談は、要約・分類し直し・提案で AI に送らない', async () => {
  const from = (file: string) => import(join(process.cwd(), 'src/lib/server', file)) as Promise<Record<string, (caseId: string) => Promise<boolean>>>
  const [{ summarizeResolvedCase }, { reclassifyCase }, { generateSuggestions }] = await Promise.all([from('caseKnowledge.ts'), from('caseAi.ts'), from('suggestions.ts')])
  for (const withdrawn of [true, false]) {
    for (const [work, status] of [[summarizeResolvedCase, 'RESOLVED'], [reclassifyCase, 'OPEN']] as const) {
      buildDb({ status, subject: 'PERSON', proxy: false, withdrawn })
      await work(CASE)
      assert.equal(aiCalls > 0, !withdrawn, `${work.name} ${withdrawn}`)
    }
  }
  buildDb({ status: 'OPEN', subject: 'PERSON', proxy: false, withdrawn: true })
  assert.equal(await generateSuggestions(CASE), false)
  assert.deepEqual([aiCalls, writes], [0, []])
})

// ---------------------------------------------------------------------------
// 3. 中身のある表を読むファイル。増えたら、退会した相談の中身を返さないことを確かめて、ここに止め方と一緒に足す
// ---------------------------------------------------------------------------
const READERS: Record<string, string> = {
  // 運営だけが読む(requireAdmin。本文を返すものは caseViewLog に残す)
  'app/api/admin/cases/[id]/route.ts': '運営', 'app/api/admin/indicators/route.ts': '運営', 'app/api/admin/summaries/route.ts': '運営',
  'app/api/admin/coordinators/route.ts': '運営。番号だけ', 'app/api/admin/stats/route.ts': '運営。件数だけ',
  'app/api/admin/cases/[id]/handover-code/route.ts': '運営。番号と状態だけ。consulteeWithdrew で断る', 'lib/server/contractEnd.ts': 'consulteeWithdrew。番号だけ(運営の画面と、契約の解除の知らせの宛先)',
  'app/api/admin/referrals/[referralId]/route.ts': '運営。番号だけ', 'lib/server/referrals.ts': 'tellReferral.ts の mayTell。番号だけ(運営の画面と、伝えたことの知らせの宛先)',
  // resolveCaseAccess が、入れない相談として止める
  'lib/server/caseAccess.ts': '判定の本体', 'app/api/cases/[id]/actions/route.ts': 'resolveCaseAccess', 'app/api/cases/[id]/addenda/route.ts': 'resolveCaseAccess',
  'app/api/cases/[id]/messages/translate/route.ts': 'resolveCaseAccess', 'app/api/cases/[id]/offers/[offerId]/route.ts': 'resolveCaseAccess', 'app/api/cases/[id]/referrals/route.ts': 'resolveCaseAccess',
  'lib/server/messages.ts': 'resolveCaseAccess を通った相談だけ', 'lib/server/consulteeView.ts': 'resolveCaseAccess を通った相談だけ',
  'lib/server/individualIdentity.ts': 'resolveCaseAccess を通った相談だけ。返すのは番号だけ(facePhotoDb.test.ts)',
  // supporterCaseAccess(decorate・loadSupportCase)が WITHDRAWN にして、中身の行を渡さない
  'lib/server/supportCases.ts': '判定の本体', 'lib/server/replyWaits.ts': 'supporterCaseAccess。番号と宛先だけ', 'lib/server/coordinator.ts': 'supporterCaseAccess・loadSupportCase',
  'app/api/support/cases/[id]/invite/route.ts': 'loadSupportCase', 'app/api/support/cases/[id]/member/route.ts': 'loadSupportCase', 'app/api/support/cases/[id]/offer/route.ts': 'loadSupportCase',
  'app/api/support/cases/[id]/route.ts': 'loadSupportCase。招いた団体の番号だけ', 'app/api/support/cases/[id]/report/route.ts': 'loadSupportCase', 'app/api/support/coordinator/cases/[id]/recruit/route.ts': 'loadSupportCase。返すのは番号だけ',
  // consulteeWithdrew で先に除く・呼ぶ側が見せてよい相談の id だけを渡す
  'lib/server/myCases.ts': 'consulteeWithdrew', 'lib/server/caseAddenda.ts': '呼ぶ側が絞る', 'lib/server/lastMessages.ts': '呼ぶ側が絞る', 'lib/server/suggestions.ts': 'consulteeWithdrew・呼ぶ側が絞る',
  // companyEligible の中の consulteeWithdrew で止める(#207)
  'lib/server/companyListings.ts': 'companyEligible',
  // AI に送る前に consulteeWithdrew で止める
  'lib/server/caseAi.ts': 'consulteeWithdrew', 'lib/server/caseKnowledge.ts': 'consulteeWithdrew',
  // 中身を返さない(件数・番号・宛先・状態だけ)
  'app/api/cases/route.ts': '届ける・件数', 'app/api/support/proxy/route.ts': '届ける', 'app/api/handover/route.ts': '番号だけ', 'app/api/cron/auto-close-cases/route.ts': '番号と状態だけ', 'lib/server/unmatchedCases.ts': '番号だけ',
  'app/api/support/invitations/[offerId]/route.ts': '状態だけ', 'app/api/support/indicators/[code]/route.ts': '解決した相談の数だけ',
  'lib/server/coordinatorStats.ts': '5 件未満を伏せた数だけ(coordinatorStats.ts)。相談ごとの行は出さない', 'lib/server/offerStanding.ts': '状態と見える範囲の列だけ', 'lib/server/notifyUser.ts': '宛先だけ',
  'lib/server/organizationContact.ts': '宛先だけ', 'lib/server/systemMessages.ts': '知らせの書き込みだけ', 'lib/server/contributions.ts': '機微・18歳未満の印だけ', 'lib/server/withdraw.ts': '件数だけ',
}
test('中身のある表を読むファイルは、止め方をすべて決めてある', () => {
  const src = join(process.cwd(), 'src')
  const tables = /from\('(cases|messages|message_translations|case_addenda|case_translations|case_suggestions|case_referrals|case_indicators|case_internal_notes|case_summaries|offers|ratings|coordinator_nudges|case_company_needs|case_shown_suggestions)'\)/
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && tables.test(readFileSync(join(src, f), 'utf8')))
  assert.deepEqual(files.sort(), Object.keys(READERS).sort())
  for (const [file, how] of Object.entries(READERS)) {
    for (const name of how.match(/resolveCaseAccess(?!\s*を通った)|loadSupportCase|supporterCaseAccess|consulteeWithdrew/g) ?? []) {
      const text = readFileSync(join(src, file), 'utf8')
      // コーディネーターの 1 件の画面と「登録をすすめる」は、coordinatorCaseDetail の中で loadSupportCase を通す
      assert.ok(text.includes(`${name}(`) || (name === 'loadSupportCase' && text.includes('coordinatorCaseDetail(')), `${file} が ${name} を通っていない`)
    }
    if (how.startsWith('運営')) assert.match(readFileSync(join(src, file), 'utf8'), /await requireAdmin\(request\)/, file)
  }
})
