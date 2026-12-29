// 会社も相談の提案に入れる決まり(#207): 設定・会社を出してよい相談・何社まで・並べ方・種類を選ぶ AI の答え・取り込みの決まり・画面。実行: npm run test:units
// 本物の API と DB でのことは companyListingsDb.test.ts が見る。会社の名前はすべて架空
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { stubModules } from './apiOnPostgres'
import { companyListingsEnabled } from '../../src/lib/companyListingsEnabled'
import { COMPANY_SERVICE_KEYS, isCompanyArea, isPrefectureCode } from '../../src/lib/domain/companyServices'
import { PERSON_COMPANY_INDICATORS, companyEligible, orderCompanies, placeCompanies, type CaseIndicator, type CompanyCase } from '../../src/lib/domain/companySuggestion'
import { optionsFor } from '../../src/lib/domain/intake'
import { companyListFile, planCompanyImport, type ExistingListing } from '../../src/lib/domain/companyImport'
import { COMPANY_SERVICE_SCHEMA, buildCompanyServicePrompt, parseCompanyService } from '../../src/lib/ai/prompts/chooseCompanyService'

test('動くのは「true」のときだけ。Staging は wrangler.jsonc で開け、本番の設定には書かない', () => {
  for (const [value, on] of [[undefined, false], ['', false], ['false', false], ['1', false], ['TRUE', false], ['true', true], [' true\n', true]] as const) assert.equal(companyListingsEnabled({ COMPANY_LISTINGS_ENABLED: value }), on, String(value))
  const [staging, production] = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8').split('"production": {')
  assert.match(staging, /"COMPANY_LISTINGS_ENABLED": "true"/)
  assert.doesNotMatch(production, /"COMPANY_LISTINGS_ENABLED"/)
})

test('会社の一覧を読むのは決まったファイルだけで、どこも設定を見てから読む(団体の数・公開の一覧・証明書・コーディネーターの画面に混ざらない)', () => {
  const src = join(process.cwd(), 'src')
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(join(src, f), 'utf8')] as const)
  assert.deepEqual(files.filter(([, s]) => /from\('(company_listings|case_company_needs|case_shown_suggestions)'\)/.test(s)).map(([f]) => f), ['lib/server/companyListings.ts'])
  const users = files.filter(([, s]) => /import \{[^}]*\} from '(@\/lib\/server|\.)\/companyListings'/.test(s))
  assert.deepEqual(users.map(([f]) => f).sort(), ['app/api/admin/cases/[id]/route.ts', 'app/api/admin/companies/[id]/route.ts', 'app/api/admin/companies/route.ts', 'app/api/cases/[id]/referrals/route.ts', 'lib/server/suggestions.ts'])
  for (const [f, s] of users) assert.match(s, /companyListingsEnabled\(\)/, f)
})

const base: CompanyCase = { status: 'OPEN', subject_type: 'PERSON', owner_user_id: 'u', proxy_organization_id: null, region_country: 'JP', region_code: 'JP-13', urgency: 'Medium', is_sensitive: false, is_minor: false, consultee_withdrawn_at: null, intake_qna: { indicators: ['17.6.1'] } }
const eligible = (c: Partial<CompanyCase> = {}, decided: CaseIndicator[] = []) => companyEligible({ ...base, ...c }, decided)
const codes = (...indicators: string[]) => ({ intake_qna: { indicators } })
test('会社を出してよいのは、受付中で、緊急でも機微でも18歳未満でもない、日本の都道府県が分かる相談だけ。本人が引き継ぐ前の代理の相談には出さない', () => {
  for (const c of [{}, { region_country: null }, { urgency: null }, { proxy_organization_id: 'o' }, { subject_type: 'COMPANY', intake_qna: null }, { subject_type: 'COMMUNITY', owner_user_id: null, ...codes() }]) assert.equal(eligible(c), true, JSON.stringify(c))
  for (const c of [
    { status: 'MATCHED' }, { status: 'RESOLVED' }, { status: 'CLOSED' }, { status: 'CANCELLED' }, { subject_type: 'NATION', ...codes() }, { subject_type: 'OTHER' },
    { region_country: 'US' }, { region_code: null }, { region_code: 'US-CA' }, { region_code: 'JP' }, { region_code: 'JP-48' },
    { urgency: 'High' }, { is_sensitive: true }, { is_sensitive: null }, { is_minor: true }, { is_minor: null }, { consultee_withdrawn_at: '2026-12-29T00:00:00Z' },
    { proxy_organization_id: 'o', owner_user_id: null },
  ]) assert.equal(eligible(c), false, JSON.stringify(c))
})

test('個人の相談: 選択肢のうち、出してよい番号だけが付いているときにだけ出す。番号が無い・知らない番号・外の番号が 1 つでもあれば出さない', () => {
  const options = optionsFor('PERSON').map((o) => o.id)
  assert.deepEqual(options.filter((code) => eligible(codes(code))), ['4.4.1', '6.1.1', '6.2.1', '9.1.1', '9.c.1', '11.2.1', '17.6.1', '17.8.1'])
  assert.deepEqual([...PERSON_COMPANY_INDICATORS].filter((code) => !options.includes(code)), [])
  for (const code of options.filter((x) => !PERSON_COMPANY_INDICATORS.has(x))) assert.equal(eligible(codes('17.6.1', code)), false, code)
  for (const c of [codes(), { intake_qna: null }, { intake_qna: {} }, codes('99.1.1')]) assert.equal(eligible(c), false, JSON.stringify(c))
})

test('会社・地域の相談: 人の命と健康・暴力・差別・子ども・借金などの番号か、知らない番号があれば出さない', () => {
  for (const [subject_type, blocked] of [['COMPANY', ['1.a.2', '3.b.2', '5.5.2', '8.7.1', '8.8.1', '9.3.2', '11.5.3', '16.4.1', '16.a.1', '17.4.1']], ['COMMUNITY', ['3.d.1', '11.5.3', '16.a.1', '17.3.2']]] as const) {
    assert.deepEqual(optionsFor(subject_type).map((o) => o.id).filter((code) => !eligible({ subject_type, ...codes(code) })), blocked)
    assert.equal(eligible({ subject_type, ...codes('99.1.1') }), false)
  }
})

test('運営が指標の仕分けで足した・確定した番号も、確かめる前の AI の番号も数え、運営が外した番号は数えない', () => {
  const row = (indicator_code: string, status: string) => ({ indicator_code, status })
  assert.equal(eligible({}, [row('4.1.2', 'CONFIRMED')]), false)
  assert.equal(eligible({}, [row('4.1.2', 'PROPOSED')]), false)
  assert.equal(eligible({}, [row('4.1.2', 'REJECTED')]), true)
  assert.equal(eligible(codes('17.6.1', '4.1.2'), [row('4.1.2', 'REJECTED')]), true)
  assert.equal(eligible({}, [row('17.6.1', 'REJECTED')]), false)
  assert.equal(eligible(codes(), [row('9.c.1', 'CONFIRMED')]), true)
  // AI の番号を外したあとに、運営が同じ番号を足した
  assert.equal(eligible({}, [row('4.1.2', 'REJECTED'), row('4.1.2', 'CONFIRMED')]), false)
})

const at = (n: number, area_code = 'JP-13') => ({ area_code, corporate_number: String(n).padStart(13, '0') })
const names = (list: { corporate_number: string }[]) => list.map((c) => Number(c.corporate_number))
test('都道府県の会社が先で、全国の会社があと。同じ相談ではいつも同じ順で、1 社減っても残りの順は変わらない。相談が違えば偏らない', () => {
  const all = [at(1, 'JP'), at(2), at(3), at(4), at(5, 'JP')]
  const order = names(orderCompanies('case-1', all))
  assert.deepEqual([...order.slice(0, 3)].sort(), [2, 3, 4])
  assert.deepEqual(names(orderCompanies('case-1', [...all].reverse())), order)
  assert.deepEqual(names(orderCompanies('case-1', all.filter((c) => Number(c.corporate_number) !== order[0]))), order.slice(1))
  const first = Array.from({ length: 600 }, (_, i) => names(orderCompanies(`case-${i}`, all))[0])
  for (const n of [2, 3, 4]) assert.ok(first.filter((x) => x === n).length > 150, `${n} が先頭になる回数が偏っている`)
  assert.deepEqual(names(orderCompanies('case-1', [at(2, 'JP'), at(2)])), [2])
})

test('会社は 1 社まで(支援団体と窓口が 1 つ以下のときだけ 2 社まで)で、合わせて 3 つを超えない。前に出した団体と、運営に伝えるよう頼んだ団体は外さない', () => {
  const orgs = (n: number) => ['A', 'B', 'C'].slice(0, n).map((id) => ({ id }))
  const place = (n: number, companies: number, asked: string[] = []) => {
    const r = placeCompanies(orgs(n), new Set(asked), [1, 2, 3].slice(0, companies))
    return `${r.organizations.map((o) => o.id).join('')}|${r.companies.join('')}`
  }
  assert.deepEqual([0, 1, 2, 3].map((n) => place(n, 3)), ['|12', 'A|12', 'AB|1', 'AB|1'])
  assert.deepEqual([0, 1, 2, 3].map((n) => place(n, 1)), ['|1', 'A|1', 'AB|1', 'AB|1'])
  assert.deepEqual([0, 1, 2, 3].map((n) => place(n, 0)), ['|', 'A|', 'AB|', 'ABC|'])
  assert.deepEqual([place(3, 1, ['C']), place(3, 1, ['B', 'C']), place(3, 1, ['A', 'B', 'C'])], ['AC|1', 'BC|1', 'ABC|'])
})

test('種類を選ぶ AI の答えは、決まった一覧か NONE の 1 語だけ。ほかは会社を出さない', () => {
  assert.deepEqual((COMPANY_SERVICE_SCHEMA as { properties: { service: { enum: string[] } } }).properties.service.enum, [...COMPANY_SERVICE_KEYS, 'NONE'])
  assert.equal(parseCompanyService({ service: 'MOVING' }), 'MOVING')
  for (const service of ['NONE', 'moving', '', 'constructor', 'toString', null, 1, ['MOVING']]) assert.equal(parseCompanyService({ service }), null, String(service))
  assert.equal(parseCompanyService({}), null)
  const { system, user } = buildCompanyServicePrompt({ subject: 'COMPANY', fencedText: '<consultation>相談</consultation>' })
  assert.ok(user.endsWith('<consultation>相談</consultation>') && !system.includes('<consultation>相談'))
  for (const word of ['命', '暴力', '虐待', 'いじめ', '病気', '介護', '子育て', '借金', '法律']) assert.ok(system.includes(word), word)
})

test('地域の値は、全国か 47 都道府県だけ', () => {
  assert.deepEqual(['JP', 'JP-01', 'JP-47', 'JP-00', 'JP-48', 'JP-1', 'US'].map(isCompanyArea), [true, true, true, false, false, false, false])
  assert.equal(isPrefectureCode('JP'), false)
})

const listing = (n: number, o: Record<string, unknown> = {}) => ({ service: 'MOVING', area: 'JP-13', name: `見本${n}`, address: '東京都', website_url: `https://www.c${n}.example/`, checked_at: '2026-12-28T00:00:00Z', evidence_urls: [], corporate_number: String(n).padStart(13, '0'), ...o })
const file = (listings: unknown[]) => ({ corporate_number_source: { data_date: '2026-12-28' }, listings })
const saved = (n: number, o: Partial<ExistingListing> = {}): ExistingListing => ({ id: `id${n}`, service_key: 'MOVING', area_code: 'JP-13', corporate_number: String(n).padStart(13, '0'), website_url: `https://www.c${n}.example/`, unlisted_at: null, hidden_at: null, hidden_reason: null, ...o })
const plan = (existing: ExistingListing[], listings: unknown[]) => {
  const p = planCompanyImport(existing, companyListFile.parse(file(listings)))
  return { added: p.added.map((r) => `${Number(r.corporate_number)}${r.hidden_reason ?? ''}`), updated: p.updated.map((r) => Number(r.corporate_number)), restored: p.restored, unlisted: p.unlisted }
}
test('取り込み: 足す・新しくする・戻す・外す。運営が掲載をやめた会社は、ほかの種類や、法人番号が変わったサイトで載っていても止めたまま', () => {
  assert.deepEqual(plan([saved(1), saved(2), saved(3, { unlisted_at: 'x' }), saved(4, { unlisted_at: 'x' })], [listing(1), listing(3), listing(5)]), { added: ['5'], updated: [1, 3], restored: 1, unlisted: ['id2'] })
  const stopped = [saved(1, { hidden_at: 'x', hidden_reason: '報告' })]
  assert.deepEqual(plan(stopped, [listing(1), listing(1, { service: 'PRINTING' }), listing(9, { website_url: 'https://c1.example/other' }), listing(2)]).added, ['1報告', '9報告', '2'])
})

test('取り込み: 形の合わない一覧・空の一覧・同じ会社が重なる一覧は断る', () => {
  assert.equal(companyListFile.safeParse(file([listing(1)])).success, true)
  for (const bad of [
    file([]), {}, { listings: [listing(1)] }, file([listing(1), listing(1)]),
    ...[{ service: 'NURSING' }, { area: 'JP-48' }, { area: 'US' }, { website_url: 'http://a.example/' }, { website_url: 'javascript:alert(1)' }, { website_url: 'https:c.example' }, { website_url: 'https:\\\\c.example' }, { website_url: ' https://c.example/' }, { website_url: 'https://bank.example@c.example/' }, { website_url: 'https://u:p@c.example/' }, { website_url: 'https://@c.example/' }, { evidence_urls: ['https://u@c.example/'] }, { corporate_number: '12' }, { name: ' ' }, { evidence_urls: ['ftp://a'] }].map((o) => file([listing(1, o)])),
  ]) assert.equal(companyListFile.safeParse(bad).success, false, JSON.stringify(bad))
})

// 提案の画面を、本物の部品で描く。文の代わりに鍵を並べる
let payload: unknown = null
const box = ({ children }: { children?: ReactNode }) => createElement('span', null, children)
stubModules({
  '@/lib/client/api': { apiFetch: async () => ({}), ApiError: class extends Error {} },
  'next-intl': { useTranslations: (n: string) => (key: string, values?: Record<string, unknown>) => `[${n}.${key}${values ? ` ${Object.values(values).join()}` : ''}]`, useLocale: () => 'ja' },
  '@/i18n/navigation': { Link: box, useRouter: () => ({}), usePathname: () => '/' },
  '@/lib/client/useLoad': { useLoad: () => ({ data: payload, error: null, reload: async () => undefined }) },
})
const org = { id: 'o1', kind: 'ORGANIZATION', name: '見本の団体', reason: '理由', channels: [], area: null, phone: null, website: 'https://org.example/', hours: null, unregistered: true, canShare: true, attribution: null, sourceUrl: 'https://source.example/' }
const NONE = { pending: false, suggestions: [], general: null, addendum: { allowed: false, maxChars: 500 } }
const company = (n: number, area: unknown) => ({ id: `c${n}`, name: `見本会社${n}`, website: `https://c${n}.example/`, area })
async function render(data: unknown): Promise<string> {
  payload = data
  const { Referrals } = await import('../../src/components/consult/Referrals')
  return renderToStaticMarkup(createElement(Referrals, { caseId: 'c', canDecide: true, asked: [], onAddendum: async () => undefined }))
}
test('画面: 会社は支援団体のあとに、印・費用・対応する地域・サイトだけで出す。会社が無ければ、会社の文も出典も出ない', async () => {
  for (const data of [{ ...NONE, suggestions: [org], addendum: null }, NONE]) {
    const without = await render(data)
    assert.doesNotMatch(without, /companies|houjin/)
    const html = await render({ ...data, companies: [company(1, { kind: 'PREFECTURE', name: '東京都' }), company(2, { kind: 'NATIONWIDE' })], registryDate: '2026-12-28' })
    // 会社を足しても、ほかの部分は変わらない
    const part = html.match(/<section class="flex flex-col gap-2 pt-4[\s\S]*?<\/section>/)![0]
    const wrapped = html.replace(part, '').replace('<div class="pb-4"></div>', '')
    assert.equal(wrapped.replace(/_R_\w+_/g, ''), without.replace(/_R_\w+_/g, ''))
    for (const word of ['companies.label', 'companies.company', 'companies.paid', 'companies.prefecture 東京都', 'companies.nationwide', 'companies.note', 'companies.registry 2026年12月28日', '見本会社1', '見本会社2']) assert.ok(part.includes(word), word)
    assert.doesNotMatch(part, /okToShare|tel:|referrals\.(organization|public)\]/)
    for (const n of [1, 2]) assert.match(part, new RegExp(`<a [^>]*href="https://c${n}\\.example/"[^>]*>`))
    const links = part.match(/<a [^>]*href="https:\/\/c\d\.example\/"[^>]*>/g)!
    for (const a of links) assert.ok(a.includes('target="_blank"') && a.includes('rel="noopener noreferrer nofollow"'), a)
  }
})
