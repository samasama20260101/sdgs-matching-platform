// 会社も相談の提案に入れる(#207)を、移行をすべて流した使い捨ての DB に、本物の API を service_role でつないで確かめる。実行: npm run test:units
// いちばん大事なこと: COMPANY_LISTINGS_ENABLED が無い環境では、API の答え・AI の呼び出し・読み書きする表が、機能のなかったときと同じ。
// 会社の名前はすべて架空。偽物は AI とログインだけ
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { recruitmentDb, id, OTHER_ORG, P } from './recruitmentFixture'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { importCompanies } from '../companyImport'
import { companyListFile } from '../../src/lib/domain/companyImport'
import type { SupabaseClient } from '@supabase/supabase-js'

const db = recruitmentDb('companyListingsDb', 55463)
const { skip, ok } = db
const base = supabaseOn({ ...db, args: () => db.args('service_role') })
const CASE = id(51)
const ORGS = [id(71), id(72), id(73)]
let tables: string[] = []
let broken: string | null = null
// 種類を選ぶ AI を待つあいだに起きること・操作の記録だけが失敗すること
let whileChoosing = () => undefined as unknown
let refuseAudit = false
// 団体か種類を保存する直前に起きること
let beforeSaving: (table: string) => Promise<unknown> = async () => undefined
// 提案の候補を引く所と、提案と台帳をつなぐ所だけは、supabase-js の形を SQL に直せないので、ここで形を合わせる
const client = {
  ...base,
  rpc: (name: string, args: Record<string, unknown>) => (name === 'match_directory_by_indicators' ? Promise.resolve({ data: ORGS.map((x) => ({ id: x })), error: null }) : base.rpc(name, args)),
  from(table: string) {
    tables.push(table)
    if (table === broken) throw new Error('つながらない')
    const q = base.from(table)
    if (table === 'audit_logs' && refuseAudit) return { insert: async () => ({ error: { code: 'X', message: '断られた' } }) }
    if (table === 'case_suggestions' || table === 'case_company_needs') {
      const write = (name: 'insert' | 'upsert') => (...args: unknown[]) => beforeSaving(table).then(() => (base.from(table) as unknown as Record<string, (...a: unknown[]) => PromiseLike<unknown>>)[name](...args))
      Object.assign(q, { insert: write('insert'), upsert: write('upsert') })
    }
    if (table === 'directory_entries') return Object.assign(q, { or: () => q, overlaps: () => q })
    if (table === 'case_suggestions') return Object.assign(q, { select: (columns?: string) => (columns?.includes('directory_entries(') ? base.from('(SELECT s.*, to_json(d) AS entry, to_json(d) AS directory_entries FROM case_suggestions s JOIN directory_entries d ON d.id = s.directory_entry_id) saved') : q) })
    return q
  },
}
// AI が相談を読み、当てはまる困りごとが無いと答えた記録
const NONE_FOUND = '{"version":4,"kind":"CLASSIFICATION","indicators":[]}'
const reason = (n: number) => `この相談に合う見本の理由${n}`
let ai: { task: string; user: string }[] = []
let service: unknown = 'MOVING'
// 種類と一緒に答える、相談の事情。undefined は、答えに欄が無い
let concerns: unknown = []
let admin = true
// 代理登録をした団体の人として開く
let proxy = false
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: client },
  '@/lib/api/auth': {
    requireActiveAppUser: async () => ({ appUser: { id: proxy ? P.他団体の管理者 : P.相談者 }, aal: 'aal2', consents: { supporter: true } }),
    requireAuthUser: async () => ({ authUser: { id: admin ? P.運営 : P.相談者, email: 'a@example.com' }, aal: 'aal2' }),
    requireAdmin: async () => (admin ? { appUser: { id: P.運営 } } : { response: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
  },
  // 代理登録をした団体の、承認済みのメンバー
  '@/lib/faces': { canSupportNow: async () => true, loadFaces: async () => ({ organizations: proxy ? [{ kind: 'ORGANIZATION', organizationId: OTHER_ORG, supporter: true, canSupport: true, keepsOngoing: true }] : [], individual: null }) },
  '@/lib/ai/client': {
    isEmbeddingConfigured: () => false,
    generateJson: async (task: string, prompt: { user: string }) => {
      ai.push({ task, user: prompt.user })
      if (task === 'company_need') {
        whileChoosing()
        if (service === 'THROW') throw new Error('落ちた')
        if (service instanceof Error) return { ok: false, code: 'TIMEOUT' }
        return { ok: true, provider: 'x', model: 'm', json: { concerns, service } }
      }
      if (task === 'suggest') return { ok: true, provider: 'x', model: 'm', json: { needs: ['困りごと'], drop: [], picks: picked.map((n) => ({ id: `c${n}`, reason: reason(n) })) } }
      return { ok: true, provider: 'x', model: 'm', json: classified }
    },
  },
  '@/lib/server/opsNotify': { notifyOps: async () => undefined },
})
let picked = [1, 2, 3]
let classified: Record<string, unknown> = {}
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test'
const setOn = (on: boolean) => { if (on) process.env.COMPANY_LISTINGS_ENABLED = 'true'; else delete process.env.COMPANY_LISTINGS_ENABLED }

before(() => {
  if (skip) return
  db.start()
  ok(`INSERT INTO regions (code, country, level, name_local, name_en) VALUES ('JP-13', 'JP', 'prefecture', '東京都', 'Tokyo'), ('JP-14', 'JP', 'prefecture', '神奈川県', 'Kanagawa')`)
})
after(() => { if (!skip) db.stop() })

const number = (n: number) => String(n).padStart(13, '0')
const listing = (n: number, o: Record<string, unknown> = {}) => ({ service: 'MOVING', area: 'JP-13', name: `見本会社${n}`, address: '東京都', website_url: `https://c${n}.example/`, checked_at: '2026-12-28T00:00:00Z', evidence_urls: [`https://c${n}.example/area`], corporate_number: number(n), ...o })
const importAll = (listings: unknown[], apply = true) => {
  const lines: string[] = []
  return importCompanies(client as unknown as SupabaseClient, companyListFile.parse({ corporate_number_source: { data_date: '2026-12-28' }, listings }), apply, (l) => lines.push(l)).then(() => lines.join('\n'))
}
beforeEach(async () => {
  if (skip) return
  await runAfter()
  db.people()
  setOn(true)
  admin = true
  proxy = false
  broken = null
  whileChoosing = () => undefined
  refuseAudit = false
  beforeSaving = async () => undefined
  service = 'MOVING'
  concerns = []
  picked = [1, 2, 3]
  classified = {}
  // people() は団体の表を空にするので、団体につながる台帳の行も消える
  ok(`TRUNCATE company_listings, case_company_needs, case_shown_suggestions;
    INSERT INTO directory_entries (id, entry_key, kind, categories, name, address_precision, service_scope, service_codes, prefecture_code, source_id, source_url, license, verification_status, accepts_consultation, consult_indicators, consult_subjects, consult_channels, consult_summary) VALUES
      ${ORGS.map((x, i) => `('${x}', 'k${i}', 'ORGANIZATION', '{NPO}', '見本の団体${i + 1}', 'NONE', 'NATIONWIDE', '{}', 'JP-13', 's', 'https://source.example/', 'x', 'SOURCE_OFFICIAL', 'YES', '{17.6.1}', '{PERSON,COMPANY,COMMUNITY}', '{PHONE}', '要約')`).join(', ')};
    INSERT INTO cases (id, title, description_free, owner_user_id, status, display_id, subject_type, region_country, region_code, urgency, is_sensitive, is_minor, intake_qna, ai_sdg_suggestion, locale, created_at) VALUES ('${CASE}', '題', '引っ越しの荷物を運べない。電話は 090-1234-5678', '${P.相談者}', 'OPEN', 'C-1', 'PERSON', 'JP', 'JP-13', 'Medium', false, false, '{"indicators":["17.6.1"],"indicator_source":"AI"}', '{"version":4,"kind":"CLASSIFICATION","indicators":["17.6.1"]}', 'ja', now() - interval '1 hour')`)
  await importAll([listing(1), listing(2), listing(3, { area: 'JP' }), listing(4, { area: 'JP-14' }), listing(5, { service: 'PRINTING' })])
  ai = []
  tables = []
})

type Shown = { suggestions: { name: string }[]; companies?: { id: string; name: string; website: string; area: unknown }[]; registryDate?: string; general: unknown; addendum: unknown; pending: boolean }
const open = async () => (await callApi('cases/[id]/referrals', 'GET', { params: { id: CASE } })).body as Shown
const shown = async () => { const b = await open(); return [...b.suggestions.map((s) => s.name.replace('見本の団体', '団体')), ...(b.companies ?? []).map(() => '会社')].join(' ') }
const need = () => ok('SELECT string_agg(service_key, \',\') FROM case_company_needs')
const set = (columns: string) => ok(`UPDATE cases SET ${columns} WHERE id = '${CASE}'`)
// 提案を初めから作り直す(新しく届いた相談と同じにする)
const again = () => ok(`UPDATE cases SET suggestions_generated_at = NULL WHERE id = '${CASE}'; DELETE FROM case_suggestions; DELETE FROM case_shown_suggestions`)
const COMPANY_TABLES = ['company_listings', 'case_company_needs', 'case_shown_suggestions']

test('設定が無い環境では、答え・AI の呼び出し・読み書きする表が、機能のなかったときと同じ。選んだ種類が残っていても出さない', { skip }, async () => {
  const card = (n: number) => ({ id: ORGS[n - 1], kind: 'ORGANIZATION', name: `見本の団体${n}`, reason: reason(n), channels: ['PHONE'], area: { kind: 'NATIONWIDE' }, phone: null, website: null, hours: null, unregistered: true, canShare: true, attribution: null, sourceUrl: 'https://source.example/' })
  const before = { pending: false, suggestions: [1, 2, 3].map(card), general: null, addendum: null }
  for (const value of [undefined, 'false', '']) {
    again()
    setOn(false)
    if (value !== undefined) process.env.COMPANY_LISTINGS_ENABLED = value
    ok(`INSERT INTO case_company_needs (case_id, service_key, chosen_at) VALUES ('${CASE}', 'MOVING', now()) ON CONFLICT DO NOTHING`)
    ai = []
    tables = []
    assert.deepEqual(await open(), before)
    assert.deepEqual(ai.map((a) => a.task), ['suggest'])
    assert.deepEqual(tables.filter((t) => COMPANY_TABLES.includes(t) || t === 'case_referrals' || t === 'case_indicators'), [])
  }
  setOn(false)
  // 運営の画面と API・/api/me にも出ない
  assert.equal((await callApi('admin/companies', 'GET')).status, 404)
  assert.equal((await callApi('admin/companies/[id]', 'PATCH', { params: { id: id(1) }, json: { action: 'SHOW' } })).status, 404)
  assert.ok(!('companyListings' in (await callApi('me', 'GET')).body))
})

test('設定がある環境では、運営の /api/me にだけ印が付く', { skip }, async () => {
  assert.equal((await callApi('me', 'GET')).body.companyListings, true)
  admin = false
  assert.ok(!('companyListings' in (await callApi('me', 'GET')).body))
})

test('必要なサービスがある相談では、支援団体のあとに会社を 1 社出す。開き直しても同じ会社で、AI を呼び直さない', { skip }, async () => {
  const first = await open()
  assert.deepEqual([first.suggestions.map((s) => s.name), first.companies?.length, first.registryDate], [['見本の団体1', '見本の団体2'], 1, '2026-12-28'])
  assert.match(first.companies![0].name, /^見本会社[12]$/)
  assert.deepEqual(first.companies![0].area, { kind: 'PREFECTURE', name: '東京都' })
  // 画面に渡すのは 4 つだけ(法人番号・所在地・種類は渡さない)
  assert.deepEqual(Object.keys(first.companies![0]).sort(), ['area', 'id', 'name', 'website'])
  assert.deepEqual(ai.map((a) => a.task).sort(), ['company_need', 'suggest'])
  // AI に渡す相談文は、連絡先を伏せて囲んである
  const asked = ai.find((a) => a.task === 'company_need')!.user
  assert.ok(asked.includes('<consultation>') && !asked.includes('1234'))
  for (let i = 0; i < 3; i += 1) assert.deepEqual(await open(), first)
  assert.equal(ai.length, 2)
  assert.equal(need(), 'MOVING')
})

test('支援団体が 1 つ以下のときは 2 社まで。合わせて 3 つを超えない', { skip }, async () => {
  for (const [picks, expected] of [[[1, 2], '団体1 団体2 会社'], [[1], '団体1 会社 会社'], [[], '会社 会社']] as const) {
    again()
    picked = [...picks]
    assert.equal(await shown(), expected)
  }
})

test('種類が要らない・合う会社がない・AI が使えない・壊れた答えのときは、支援団体だけを出す', { skip }, async () => {
  for (const [answer, saved] of [['NONE', ''], ['SOLAR', 'SOLAR'], [new Error('時間切れ'), ''], ['THROW', ''], ['NURSING', ''], [null, '']] as const) {
    again()
    service = answer
    assert.equal(await shown(), '団体1 団体2 団体3', String(answer))
    assert.equal(need(), saved, String(answer))
  }
})

test('種類を選んでも、事情が 1 つでもある・事情の答えが欠けている・知らない値のときは、会社を出さない', { skip }, async () => {
  // 番号が無い相談では、手元のテストの候補(指標で引く)が 0 件になり、支援団体は出ない
  for (const answer of [['MONEY'], ['VIOLENCE', 'CHILDREN'], ['UNKNOWN'], undefined, null, 'NONE']) {
    set(`intake_qna = '{"indicators":[]}', ai_sdg_suggestion = '${NONE_FOUND}'`)
    again()
    concerns = answer
    assert.equal(await shown(), '', JSON.stringify(answer))
    assert.equal(need(), '')
    again()
    concerns = []
    assert.equal(await shown(), '会社 会社')
  }
})

test('番号が無い個人の相談: 分類が成功しているときだけ出す。増える AI の呼び出しは 1 回だけで、分類の失敗・断り・未完了では呼ばない。運営が番号を足すと消える', { skip }, async () => {
  set(`intake_qna = '{"indicators":[]}'`)
  for (const record of ['NULL', `'{"version":4,"kind":"REFUSED"}'`, `'{"version":4,"kind":"CLASSIFICATION","indicators":["3.8.2"]}'`]) {
    set(`ai_sdg_suggestion = ${record}`)
    again()
    ai = []
    assert.equal(await shown(), '', record)
    assert.deepEqual([need(), ai.map((a) => a.task)], ['', []], record)
  }
  set(`ai_sdg_suggestion = '${NONE_FOUND}'`)
  again()
  ai = []
  for (let i = 0; i < 2; i += 1) assert.equal(await shown(), '会社 会社')
  assert.deepEqual(ai.map((a) => a.task), ['company_need'])
  ok(`SELECT decide_case_indicator('${CASE}', '4.1.2', 'ADD', '${P.運営}')`, 'service_role')
  assert.equal(await shown(), '')
})

test('止める言葉がある相談では、種類を選ぶ AI を呼ばない。種類を選んだあとの書き足しに事情があっても、会社は出ない', { skip }, async () => {
  for (const columns of ["description_free = '修理で10倍の料金を請求された'", `description_free = '引っ越したい', intake_qna = '{"indicators":["17.6.1"],"wish":"夫から逃げたい"}'`]) {
    set(columns)
    again()
    ai = []
    assert.equal(await shown(), '団体1 団体2 団体3', columns)
    assert.deepEqual([need(), ai.map((a) => a.task)], ['', ['suggest']], columns)
  }
  set(`description_free = '引っ越したい', intake_qna = '{"indicators":["17.6.1"]}'`)
  const addendum = (at: string, body: string) => ok(`DELETE FROM case_addenda; INSERT INTO case_addenda (case_id, seq, body, created_by_user_id, created_at) VALUES ('${CASE}', 1, '${body}', '${P.相談者}', ${at})`)
  // 種類を選ぶのを待つあいだに、書き足しが入った(選んだ AI は、その文を見ていない)
  again()
  whileChoosing = () => addendum("clock_timestamp() + interval '1 second'", '荷物は少ない')
  assert.equal(await shown(), '団体1 団体2 団体3')
  assert.equal(need(), 'MOVING')
  // 書き足しも読んで選んだ
  whileChoosing = () => undefined
  addendum("now() - interval '1 minute'", '荷物は少ない')
  again()
  assert.equal(await shown(), '団体1 団体2 会社')
  addendum("now() - interval '1 minute'", '家賃を滞納している')
  assert.equal(await shown(), '団体1 団体2 団体3')
})

test('緊急・機微・18歳未満・海外・都道府県なしの相談と、病気やもめごとの個人の相談では、種類を選ぶ AI を呼ばない', { skip }, async () => {
  for (const columns of ["urgency = 'High'", 'is_sensitive = true', 'is_minor = true', "region_country = 'US', region_code = NULL", 'region_code = NULL', `intake_qna = '{"indicators":["3.8"]}'`, `intake_qna = '{"indicators":["17.6.1","16.3.3"]}'`]) {
    set("urgency = 'Medium', is_sensitive = false, is_minor = false, region_country = 'JP', region_code = 'JP-13', subject_type = 'PERSON'")
    set(columns)
    again()
    ai = []
    const body = await open()
    assert.equal(body.companies, undefined, columns)
    assert.ok(!ai.some((a) => a.task === 'company_need'), columns)
    assert.equal(need(), '', columns)
  }
})

// 検証(2026-12-29)で見つかった抜け。種類を選ぶ AI が会社を選んでも、決まりで止まること
test('個人の相談は、会社に頼めば片付くことがある困りごとだけが付いているときにだけ出す。外の番号が 1 つでもあれば出さない', { skip }, async () => {
  for (const codes of [['4.1.2'], ['4.2.1'], ['8.7.1'], ['11.7.2'], ['17.3.2'], ['11.1.1'], ['17.6.1', '4.1.2'], ['9.9.9']]) {
    set(`intake_qna = '${JSON.stringify({ indicators: codes })}'`)
    again()
    ai = []
    assert.equal((await open()).companies, undefined, codes.join())
    assert.ok(!ai.some((a) => a.task === 'company_need'), codes.join())
  }
})

test('運営が指標の仕分けで足した・確定した番号も、同じ判定にかける。運営が外した番号は数えない', { skip }, async () => {
  const decide = (code: string, decision: string) => ok(`SELECT decide_case_indicator('${CASE}', '${code}', '${decision}', '${P.運営}')`, 'service_role')
  ok(`INSERT INTO case_indicators (case_id, indicator_code, source) VALUES ('${CASE}', '17.6.1', 'AI')`)
  assert.equal(await shown(), '団体1 団体2 会社')
  decide('17.6.1', 'CONFIRM')
  assert.equal(await shown(), '団体1 団体2 会社')
  decide('4.1.2', 'ADD')
  assert.equal(await shown(), '団体1 団体2 団体3')
  // 外の番号が、運営に外されていれば出す
  ok('DELETE FROM case_indicators')
  set(`intake_qna = '{"indicators":["17.6.1","4.1.2"]}'`)
  ok(`INSERT INTO case_indicators (case_id, indicator_code, source) VALUES ('${CASE}', '17.6.1', 'AI'), ('${CASE}', '4.1.2', 'AI')`)
  again()
  assert.equal(await shown(), '団体1 団体2 団体3')
  decide('4.1.2', 'REJECT')
  again()
  assert.equal(await shown(), '団体1 団体2 会社')
  // すべて外されたら出さない(AI が困りごとを挙げた相談で、当てはまる物が無かった相談とは違う)
  decide('17.6.1', 'REJECT')
  assert.equal(await shown(), '団体1 団体2 団体3')
})

test('提案を作るのを待つあいだに機微に上がった相談には、その応答から会社を出さない', { skip }, async () => {
  whileChoosing = () => set('is_sensitive = true')
  assert.equal(await shown(), '団体1 団体2 団体3')
  assert.equal(need(), 'MOVING')
})

test('運営が掲載をやめた会社を戻しても・一覧に戻っても、そのあいだに出した 3 つ目の団体を会社に替えない', { skip }, async () => {
  await importAll([listing(1)])
  assert.equal(await shown(), '団体1 団体2 会社')
  const [{ id: target }] = await list()
  const change = (json: unknown) => callApi('admin/companies/[id]', 'PATCH', { params: { id: target }, json })
  await change({ action: 'HIDE', reason: '苦情' })
  await change({ action: 'SHOW' })
  // だれも開いていないあいだに戻したなら、見え方は変わらない
  assert.equal(await shown(), '団体1 団体2 会社')
  await change({ action: 'HIDE', reason: '苦情' })
  assert.equal(await shown(), '団体1 団体2 団体3')
  await change({ action: 'SHOW' })
  assert.equal(await shown(), '団体1 団体2 団体3')
  again()
  await importAll([listing(9, { service: 'PRINTING' })])
  assert.equal(await shown(), '団体1 団体2 団体3')
  await importAll([listing(1)])
  assert.equal(await shown(), '団体1 団体2 団体3')
})

type AdminView = { suggestions: { name: string }[]; companies?: { service: string | null; chosenAt: string; shown: { name: string; service: string; state: string; firstShownAt: string }[] } }
const adminView = async () => (await callApi('admin/cases/[id]', 'GET', { params: { id: CASE } })).body as unknown as AdminView
test('運営の相談の画面: 選んだ種類と、実際に見せた会社・団体だけが並ぶ。会社を止めたあとも、見せたことが分かる', { skip }, async () => {
  await importAll([listing(1)])
  const { generateSuggestions } = (await import('../../src/lib/server/suggestions')) as typeof import('../../src/lib/server/suggestions')
  await generateSuggestions(CASE)
  // 作っただけで、相談者はまだ開いていない
  let view = await adminView()
  assert.deepEqual([view.suggestions, view.companies!.service, view.companies!.shown], [[], 'MOVING', []])
  await open()
  view = await adminView()
  assert.deepEqual(view.suggestions.map((s) => s.name), ['見本の団体1', '見本の団体2'])
  assert.deepEqual(view.companies!.shown.map((x) => [x.name, x.service, x.state]), [['見本会社1', 'MOVING', 'SHOWN']])
  await callApi('admin/companies/[id]', 'PATCH', { params: { id: (await list())[0].id }, json: { action: 'HIDE', reason: '苦情' } })
  await open()
  view = await adminView()
  assert.deepEqual(view.suggestions.map((s) => s.name), ['見本の団体1', '見本の団体2', '見本の団体3'])
  assert.deepEqual(view.companies!.shown.map((x) => [x.name, x.state]), [['見本会社1', 'HIDDEN']])
  // 会社と関係のない相談と、設定が無い環境では、今までどおり
  service = 'NONE'
  again()
  await open()
  view = await adminView()
  assert.deepEqual([view.suggestions.length, 'companies' in view], [3, false])
  setOn(false)
  tables = []
  assert.ok(!('companies' in (await adminView())))
  assert.deepEqual(tables.filter((t) => COMPANY_TABLES.includes(t)), [])
})

test('提案を保存している途中に画面を開いても、会社だけが出ることはない。そのとき出した団体は、あとから会社に替えない', { skip }, async () => {
  again()
  const seen: string[] = []
  beforeSaving = async (table) => {
    beforeSaving = async (next) => { if (next !== table) seen.push(`${next} ${await shown()}`) }
    seen.push(`${table} ${await shown()}`)
  }
  assert.equal(await shown(), '団体1 団体2 団体3')
  assert.deepEqual(seen, ['case_suggestions ', 'case_company_needs 団体1 団体2 団体3'])
  assert.equal(need(), 'MOVING')
  beforeSaving = async () => undefined
  // 団体を保存できなかったら、種類も残さない
  again()
  ok('DELETE FROM case_company_needs')
  beforeSaving = async () => { throw new Error('保存できない') }
  assert.equal(await shown(), '')
  assert.equal(need(), '')
  // 団体を読んだあとに、団体と種類が保存された
  const { placeSuggestions } = (await import('../../src/lib/server/companyListings')) as typeof import('../../src/lib/server/companyListings')
  beforeSaving = async () => undefined
  again()
  assert.equal(await shown(), '団体1 団体2 会社')
  assert.deepEqual(await placeSuggestions(CASE, [], true), { organizations: [], companies: [] })
})

test('会社の表が読めなくても、運営の相談の画面は開く。会社の欄だけが出ない', { skip }, async () => {
  await open()
  for (const table of ['case_company_needs', 'case_shown_suggestions', 'company_listings']) {
    broken = table
    const r = await callApi('admin/cases/[id]', 'GET', { params: { id: CASE } })
    assert.deepEqual([r.status, 'companies' in r.body, (r.body as unknown as AdminView).suggestions.length], [200, false, 3], table)
  }
})

test('掲載をやめた記録を残せなかったときは、止めたうえで、残せなかったことを返す', { skip }, async () => {
  const [{ id: target }] = await list()
  refuseAudit = true
  const r = await callApi('admin/companies/[id]', 'PATCH', { params: { id: target }, json: { action: 'HIDE', reason: '苦情' } })
  assert.deepEqual([r.status, r.body], [200, { ok: true, changed: 1, logged: false }])
  assert.equal(ok('SELECT count(hidden_at) FROM company_listings'), '1')
})

test('代理で登録し、本人がまだ引き継いでいない相談には出さない。種類を選ぶ AI も呼ばない', { skip }, async () => {
  set(`owner_user_id = NULL, assignee_user_id = '${P.他団体の管理者}', proxy_organization_id = '${OTHER_ORG}', entry_channel = 'PROXY'`)
  proxy = true
  assert.equal(await shown(), '団体1 団体2 団体3')
  assert.deepEqual([need(), ai.map((a) => a.task)], ['', ['suggest']])
})

test('会社を出していた相談が、運営の操作などで緊急・機微・18歳未満に上がるか、受付中でなくなると、開いた画面から会社が消える', { skip }, async () => {
  assert.equal(await shown(), '団体1 団体2 会社')
  for (const [up, down] of [['is_sensitive = true', 'is_sensitive = false'], ["urgency = 'High'", "urgency = 'Medium'"], ['is_minor = true', 'is_minor = false'], [`intake_qna = '{"indicators":["3.8.2"]}'`, `intake_qna = '{"indicators":["17.6.1"]}'`]]) {
    set(up)
    // 会社のために出していなかった団体が戻る。一度出したら、条件が戻っても会社に替えない
    assert.equal(await shown(), '団体1 団体2 団体3', up)
    set(down)
    assert.equal(await shown(), '団体1 団体2 団体3', down)
    again()
    assert.equal(await shown(), '団体1 団体2 会社', down)
  }
  const { status } = await callApi('admin/cases/[id]', 'PATCH', { params: { id: CASE }, json: { sensitive: true } })
  assert.equal(status, 200)
  assert.equal(await shown(), '団体1 団体2 団体3')
  set("is_sensitive = false, status = 'MATCHED'")
  assert.equal(await shown(), '')
})

test('支援団体が 0 件で会社だけが出ていた相談に、命や暴力のことを書き足すと、会社が消え、選んだ種類も消える', { skip }, async () => {
  picked = []
  assert.equal(await shown(), '会社 会社')
  const r = await callApi('cases/[id]/addenda', 'POST', { params: { id: CASE }, json: { body: '夫に殴られていて、死にたい' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  await runAfter()
  assert.equal(ok(`SELECT is_sensitive FROM cases WHERE id = '${CASE}'`), 't')
  assert.equal(await shown(), '')
  assert.equal(need(), '')
})

test('「運営から伝えてもらう」を選んだ団体は、会社があっても必ず残る', { skip }, async () => {
  const ask = (n: number) => ok(`INSERT INTO case_referrals (case_id, directory_entry_id) VALUES ('${CASE}', '${ORGS[n - 1]}')`)
  ask(3)
  assert.equal(await shown(), '団体1 団体3 会社')
  ask(1)
  ask(2)
  assert.equal(await shown(), '団体1 団体2 団体3')
})

test('種類を選んだあとに一覧へ足された会社は、その相談には出さない(見せた団体を、あとから会社に替えない)', { skip }, async () => {
  service = 'DESIGN'
  assert.equal(await shown(), '団体1 団体2 団体3')
  await importAll([listing(1), listing(6, { service: 'DESIGN' })])
  assert.equal(await shown(), '団体1 団体2 団体3')
  // あとで届いた相談(作り直した提案)には出る
  again()
  assert.equal(await shown(), '団体1 団体2 会社')
})

test('会社の表が使えないときも、支援団体の提案はこれまでどおり作り、出す', { skip }, async () => {
  for (const table of COMPANY_TABLES) {
    again()
    broken = table
    assert.equal(await shown(), '団体1 団体2 団体3', table)
    broken = null
  }
})

test('会社は「運営から伝えてもらう」の相手にできない', { skip }, async () => {
  const { companies } = await open()
  const r = await callApi('cases/[id]/referrals', 'POST', { params: { id: CASE }, json: { entryId: companies![0].id } })
  assert.notEqual(r.status, 200)
  assert.equal(ok('SELECT count(*) FROM case_referrals'), '0')
})

const list = async (query = '') => ((await callApi('admin/companies', 'GET', { query })).body.companies as { id: string; name: string; area_code: string }[])
test('運営の画面: 種類・地域・名前で絞る。掲載をやめると、同じ会社のほかの種類でも出なくなり、理由と人が記録に残る。戻せる', { skip }, async () => {
  await importAll([listing(1), listing(1, { service: 'PRINTING' }), listing(2), listing(3, { area: 'JP' })])
  assert.equal((await list()).length, 4)
  assert.deepEqual((await list('?service=PRINTING')).map((c) => c.name), ['見本会社1'])
  assert.deepEqual((await list('?area=JP')).map((c) => c.name), ['見本会社3'])
  assert.deepEqual((await list('?q=社2')).map((c) => c.name), ['見本会社2'])
  assert.deepEqual([(await list('?q=%25')).length, (await list('?state=UNLISTED')).length, (await list('?state=HIDDEN')).length], [0, 2, 0])

  const target = (await list('?service=PRINTING'))[0].id
  const change = (json: unknown, companyId = target) => callApi('admin/companies/[id]', 'PATCH', { params: { id: companyId }, json })
  for (const json of [{ action: 'HIDE' }, { action: 'HIDE', reason: '  ' }, { action: 'HIDE', reason: 'あ'.repeat(501) }, { action: 'DELETE' }, null]) assert.equal((await change(json)).status, 400)
  assert.equal((await change({ action: 'SHOW' }, id(99))).status, 404)
  assert.equal((await change({ action: 'SHOW' }, 'x')).status, 404)
  assert.deepEqual((await change({ action: 'HIDE', reason: ' 苦情 ' })).body, { ok: true, changed: 2, logged: true })
  assert.deepEqual((await list('?state=HIDDEN')).map((c) => c.name), ['見本会社1', '見本会社1'])
  // 2 回押しても、記録は 1 回
  assert.deepEqual((await change({ action: 'HIDE', reason: '別の理由' })).body, { ok: true, changed: 0, logged: true })
  const logs = () => ok(`SELECT string_agg(concat_ws(' ', action, actor_user_id, metadata->>'reason', metadata->>'rows'), ',' ORDER BY created_at) FROM audit_logs`)
  assert.equal(logs(), `admin.company_hide ${P.運営} 苦情 2`)
  // 相談の画面からも、すぐ消える
  set("region_code = 'JP-13'")
  assert.equal((await open()).companies![0].name, '見本会社2')
  assert.deepEqual((await change({ action: 'SHOW' })).body, { ok: true, changed: 2, logged: true })
  assert.equal(logs(), `admin.company_hide ${P.運営} 苦情 2,admin.company_show ${P.運営} 2`)
})

test('運営でない人は、会社の一覧を見ることも変えることもできない', { skip }, async () => {
  const [{ id: target }] = await list()
  admin = false
  assert.equal((await callApi('admin/companies', 'GET')).status, 403)
  assert.equal((await callApi('admin/companies/[id]', 'PATCH', { params: { id: target }, json: { action: 'HIDE', reason: 'x' } })).status, 403)
  assert.equal(ok('SELECT count(hidden_at) FROM company_listings'), '0')
})

test('取り込み: 2 回流しても同じ。ドライランは書かない。無くなった会社は出さず、運営が掲載をやめた会社は新しい種類で載っていても戻さない', { skip }, async () => {
  const rows = () => ok(`SELECT string_agg(concat_ws(' ', id, service_key, area_code, name, unlisted_at IS NULL, hidden_reason, created_at), E'\\n' ORDER BY id) FROM company_listings`)
  const all = [listing(1), listing(2), listing(3, { area: 'JP' }), listing(4, { area: 'JP-14' }), listing(5, { service: 'PRINTING' })]
  const before = rows()
  assert.match(await importAll(all), /新規 0.*更新 5.*無くなった 0[\s\S]*いま出せる会社 5 件/)
  assert.equal(rows(), before)
  assert.match(await importAll([listing(9)], false), /新規 1[\s\S]*無くなった 5[\s\S]*ドライラン/)
  assert.equal(rows(), before)

  const [{ id: target }] = await list('?q=会社1')
  await callApi('admin/companies/[id]', 'PATCH', { params: { id: target }, json: { action: 'HIDE', reason: '苦情' } })
  await importAll([listing(1, { name: '見本会社1 改' }), listing(1, { service: 'WEBSITE' }), listing(2)])
  const state = () => ok(`SELECT string_agg(concat_ws(' ', name, service_key, CASE WHEN hidden_at IS NOT NULL THEN '停止' || hidden_reason WHEN unlisted_at IS NOT NULL THEN '一覧から外れた' ELSE '掲載中' END), ',' ORDER BY corporate_number, service_key) FROM company_listings`)
  assert.equal(state(), '見本会社1 改 MOVING 停止苦情,見本会社1 WEBSITE 停止苦情,見本会社2 MOVING 掲載中,見本会社3 MOVING 一覧から外れた,見本会社4 MOVING 一覧から外れた,見本会社5 PRINTING 一覧から外れた')
  assert.match(await importAll([listing(1), listing(3, { area: 'JP' })]), /一覧に戻った 1/)
  assert.match(state(), /見本会社3 MOVING 掲載中/)
})
