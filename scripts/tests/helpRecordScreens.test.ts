// 手伝いの記録(#242)の出し方: 「わたしの社会貢献」・証明書・公開した記録を、本物の画面の部品で描いて確かめる。実行: npm run test:units
//   1. 手伝いが 0 回の人の画面には、手伝いのことを何も出さない。募集を開けている環境で変わるのは、公開ページに載るものの一覧だけ
//   2. 手伝いだけの人には、相談の数とその数え方を出さない。両方ある人には、数を混ぜずに並べる
// 文でなく鍵の並びを比べるので、言い回しを直しても落ちない。SCREENS_OUT=<ファイル> を付けると、本物の文(3 言語)で描いた HTML を書き出す(前の版と比べるとき)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createTranslator } from 'use-intl/core'
import { stubModules } from './apiOnPostgres'
import { certificateRecord, publicRecord, type OwnRow } from '../../src/lib/domain/contributionRecord'
import { buildLights } from '../../src/lib/domain/lights'
import * as score from '../../src/lib/domain/score'

const root = process.cwd()
const messagesOf = (locale: string) => Object.assign({}, ...readdirSync(join(root, 'messages', locale)).map((f) => ({ [f.replace('.json', '')]: JSON.parse(readFileSync(join(root, 'messages', locale, f), 'utf8')) })))
let locale = 'ja'
let real = false
const translate = (namespace: string) => {
  if (real) return createTranslator({ locale, messages: messagesOf(locale), namespace: namespace as never }) as unknown as (key: string, values?: object) => string
  return (key: string, values: object = {}) => `[${namespace.replace('support.', '')}.${key}${Object.values(values).length ? ` ${Object.values(values).join(' ')}` : ''}]`
}
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
const link = ({ children, href }: { children?: ReactNode; href: string }) => createElement('a', { href }, children)
let payload: unknown = null
let published: unknown = null
// 手伝いの募集を開けている環境か(/api/me の recruitmentsOpen)
let recruitmentsOpen = false
let pathname = '/support/contributions'
// サーバーで描くので、大きさを測る処理は動かさない
React.useLayoutEffect = () => undefined
stubModules({
  'server-only': {},
  '@/lib/client/api': { apiFetch: async () => ({}) },
  'next-intl': { useTranslations: translate, useLocale: () => locale },
  'next-intl/server': { getTranslations: async (o: { namespace: string }) => translate(o.namespace) },
  'next/navigation': { notFound: () => { throw new Error('見つからない') } },
  '@/i18n/navigation': { Link: link, getPathname: ({ href }: { href: string }) => href, useRouter: () => ({}), usePathname: () => pathname },
  '@/lib/client/useLoad': { useLoad: () => ({ data: payload, error: null }) },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: () => ReactNode }) => children() },
  '@/components/app/SessionProvider': { useReadyMe: () => ({ recruitmentsOpen, person: { age: 40 }, faces: { organizations: [], individual: {} } }), useSession: () => ({}) },
  '@/components/app/AppShell': { AppFrame: box, AppHeader: box }, '@/components/app/Footer': { Footer: box },
  '@/lib/server/recordPublications': { findPublishedRecord: async () => published },
})
Object.assign(globalThis, { window: { location: { origin: 'https://example.invalid' }, matchMedia: () => ({ matches: false }) } })

const row = (o: Partial<OwnRow>): OwnRow => ({ kind: 'RESOLVED', indicator_codes: ['4.4.1'], case_id: 'c1', organization_id: null, created_at: '2026-12-18T03:00:00Z', ...o })
const help = (n: number, o: Partial<OwnRow> = {}): OwnRow => row({ kind: 'HELPED', case_id: null, indicator_codes: [], recruitment_application_id: `a${n}`, created_at: '2027-01-20T03:00:00Z', ...o })
const RESOLVED = [row({ kind: 'THANKS', indicator_codes: [] }), row({}), row({ case_id: 'c2', organization_id: 'o1', created_at: '2026-10-01T03:00:00Z' })]
const names = new Map([['o1', '見本の相談室']])
const open = new Set(['c1', 'c2'])

async function screens(rows: OwnRow[]): Promise<Record<'mine' | 'certificate' | 'published', string>> {
  const certificate = certificateRecord(rows, open, names)
  const helped = score.helpedRows(rows)
  payload = {
    hasRecord: true, token: null, summary: score.summarizeContributions(rows, new Date('2026-12-31T00:00:00Z')), thanksWords: {}, certificate, helped: helped.length,
    ...buildLights(rows, open, [], 'me', null),
  }
  published = publicRecord(rows, open)
  const load = async (f: string) => (await import(join(root, 'src', f))) as Record<string, (p: never) => ReactElement | Promise<ReactElement>>
  const mine = (await load('app/[locale]/support/contributions/page.tsx')).default
  const { CertificateSheet } = await load('components/support/CertificateSheet.tsx')
  const page = (await load('app/[locale]/records/[token]/page.tsx')).default
  return {
    mine: renderToStaticMarkup(createElement(mine as () => ReactElement)),
    certificate: certificate ? renderToStaticMarkup(createElement(CertificateSheet as unknown as (p: Record<string, unknown>) => ReactElement, { record: certificate, name: '見本 花子', showOrganizations: true, issuedAt: '2027-01-31T00:00:00Z', token: 'abc' })) : '',
    published: renderToStaticMarkup(await page({ params: Promise.resolve({ locale, token: 'x' }) } as never)),
  }
}
const keys = (html: string) => [...html.replace(/<[^>]*>/g, '').matchAll(/\[([\w.]+(?: [^\]]*)?)\]/g)].map((m) => m[1])

const ROWS_OF_ONE = ['contrib.resolvedOn 2026年12月18日', 'contrib.resolvedOn 2026年10月1日']
const ABOUT = ['about', 'indicatorNote', 'howCounted', 'ownMethod 合同会社ｓａｍａｓａｍａ'].map((k) => `record.${k}`)
const PUBLICATION = ['row', 'rowOff', 'shown', 'shownCases', 'shownThanks', 'shownIndicators', 'notShown', 'notShownName', 'notShownOrganizations', 'notShownRecords', 'toggle', 'off'].map((k) => `contrib.publication.${k}`)

test('手伝いが 0 回の人の画面には、手伝いのことが何も出ない', async () => {
  const s = await screens(RESOLVED)
  assert.deepEqual(keys(s.published), ['record.title', 'record.lead', 'record.lights', 'record.cases 2', 'record.thanks', 'record.times 1', 'record.problems', 'sdgs.indicator.4_4_1', 'record.cases 2',
    'record.assurance', ...ABOUT, ...ABOUT])
  // 「この記録について」は、画面では畳み、印刷では開いた形で出す
  assert.match(s.published, /print:hidden"><details[^]*<section class="hidden[^"]*print:flex"/)
  // 番号・日付・1 件ずつの記録・「ありがとう」のない相談があることは、HTML のどこにもない
  assert.doesNotMatch(s.published, /4\.4\.1|202[67]|contrib\.(resolved|plain)|leaf-soft/)
  assert.deepEqual(keys(s.certificate), ['app.shell.brand', 'certificate.issuedOn 2027年1月31日', 'certificate.sheetTitle', 'certificate.sheetName', 'certificate.intro', 'record.resolved', 'record.cases 2', 'contrib.asIndividual', 'record.cases 1', 'contrib.asMemberOf 見本の相談室', 'record.cases 1',
    'certificate.thanks', 'record.times 1', 'certificate.period', 'certificate.fromTo 2026年10月 2026年12月', 'record.indicators', 'sdgs.indicator.4_4_1', 'record.cases 2', 'certificate.about', 'certificate.asOfIssue', 'certificate.nameNote', 'record.howCounted', 'record.indicatorNote', 'record.ownMethod 合同会社ｓａｍａｓａｍａ', 'certificate.checkOnline', 'certificate.issuer'])
  assert.deepEqual(keys(s.mine), ['contrib.title', 'contrib.mLabel', 'contrib.unit', 'contrib.growth 1', 'contrib.problems', 'sdgs.indicator.4_4_1', 'contrib.perIndicator 2', ...ROWS_OF_ONE,
    'contrib.thanks', 'contrib.times 1', ...PUBLICATION, 'contrib.share.certificate', 'contrib.about', 'contrib.howCounted', 'record.indicatorNote', 'contrib.keep'])
  // 記録が 1 つもない人には、地球と「相談を探す」だけ。公開・証明の行は出さない
  const none = await screens([])
  assert.deepEqual(keys(none.mine), ['contrib.title', 'contrib.empty', 'contrib.find', 'contrib.find'])
  // 運営が取り消した手伝いしかない人も、0 回と同じ
  const revoked = await screens([row({ kind: 'CORRECTION', case_id: null, indicator_codes: [], recruitment_application_id: 'a1' }), help(1)])
  assert.equal(revoked.mine, none.mine)
  for (const html of [...Object.values(s), none.mine]) assert.doesNotMatch(html, /help/i)
})

test('手伝いの募集を開けている環境: 0 回の人にも、公開ページに手伝いの回数が載ることを先に見せる。証明書と公開ページは変わらない', async () => {
  const closed = [await screens(RESOLVED), await screens([])]
  recruitmentsOpen = true
  const opened = [await screens(RESOLVED), await screens([])]
  recruitmentsOpen = false
  const added = (n: number) => { const old = keys(closed[n].mine); return keys(opened[n].mine).filter((k) => !old.includes(k)) }
  assert.deepEqual([added(0), added(1)], [['contrib.publication.shownHelped'], []])
  for (const n of [0, 1]) assert.deepEqual([opened[n].certificate, opened[n].published], [closed[n].certificate, closed[n].published])
})

test('手伝いだけの人: 相談の数・指標・その数え方を出さず、手伝いの回数と、手伝いに合う説明を出す', async () => {
  const s = await screens([help(2), help(1, { created_at: '2026-12-31T16:00:00Z' })])
  assert.deepEqual(keys(s.published), ['record.title', 'record.leadHelped', 'record.times 2', 'record.helped', 'record.about', 'record.assurance', 'record.helpedCounted'])
  // 期間は、団体が確定した日(日本時間)の年月
  assert.deepEqual(keys(s.certificate), ['app.shell.brand', 'certificate.issuedOn 2027年1月31日', 'certificate.sheetTitle', 'certificate.sheetName', 'certificate.introHelped', 'record.helped', 'record.times 2', 'certificate.period',
    'certificate.about', 'certificate.asOfIssue', 'certificate.nameNote', 'record.helpedCounted', 'certificate.checkOnline', 'certificate.issuer'])
  assert.match(s.certificate, /2027年1月</)
  const mine = keys(s.mine)
  // 手伝いの行は、募集を開けている環境だけ。公開を止める行と証明書は、いつも出す
  assert.ok(['contrib.empty', 'contrib.publication.shownHelped', 'contrib.publication.toggle', 'contrib.share.certificate'].every((k) => mine.includes(k)))
  assert.ok(!mine.includes('contrib.helped') && !mine.includes('contrib.mLabel') && !mine.includes('contrib.thanks'))
  recruitmentsOpen = true
  const opened = keys((await screens([help(2), help(1)])).mine)
  recruitmentsOpen = false
  assert.ok(opened.includes('contrib.helped') && opened.includes('contrib.helpedTimes 2'))
})

test('解決と手伝いの両方がある人: 解決の数・指標の数は変わらず、手伝いの行が増えるだけ', async () => {
  const before = await screens(RESOLVED)
  const both = await screens([help(1), ...RESOLVED])
  const added = (name: 'certificate' | 'published') => { const old = keys(before[name]); return keys(both[name]).filter((k) => !old.includes(k)) }
  assert.deepEqual(added('published'), ['record.helped', 'record.helpedCounted', 'record.helpedCounted'])
  assert.deepEqual(added('certificate'), ['certificate.introBoth', 'record.helped', 'certificate.fromTo 2026年10月 2027年1月', 'record.helpedCounted'])
  const own = keys(before.mine)
  assert.deepEqual(keys(both.mine).filter((k) => !own.includes(k)), ['contrib.publication.shownHelped'])
})

test('1 件を開いた URL: 「ありがとう」があれば手紙、なければ困りごとと日付だけ。伏せる 1 件は「解決した相談」だけ', async () => {
  const opened = async (key: string, shown: string[] = ['c1', 'c2'], rows = RESOLVED) => {
    pathname = `/support/contributions/lights/${key}`
    open.clear()
    shown.forEach((c) => open.add(c))
    const html = (await screens(rows)).mine
    pathname = '/support/contributions'
    ;['c1', 'c2'].forEach((c) => open.add(c))
    // 手紙は、狭い幅では記録の画面の後ろに続けて出る
    return keys(html.slice(html.lastIndexOf('/support/contributions"'))).filter((k) => k.includes('.'))
  }
  const back = 'contrib.title'
  assert.deepEqual(await opened('2'), [back, 'contrib.arrival.from', 'contrib.arrival.thanks', 'contrib.solved', 'sdgs.indicator.4_4_1', 'contrib.resolvedOn 2026年12月18日', 'contrib.toWorld'])
  assert.deepEqual(await opened('1'), [back, 'contrib.solved', 'sdgs.indicator.4_4_1', 'contrib.resolvedOn 2026年10月1日', 'contrib.toWorld'])
  // 困りごとを運営が確かめる前
  assert.deepEqual(await opened('1', ['c1', 'c2'], [row({ indicator_codes: [] })]), [back, 'contrib.plain', 'contrib.resolvedOn 2026年12月18日'])
  // 全部伏せる 1 件は、「ありがとう」の有無によらず同じ
  assert.deepEqual([await opened('2', []), await opened('1', [])], Array(2).fill([back, 'contrib.plain']))
})

if (process.env.SCREENS_OUT) test('本物の文で描いて書き出す', async () => {
  real = true
  const out: string[] = []
  for (locale of ['ja', 'en', 'es']) for (const rows of [RESOLVED, []]) out.push(...Object.values(await screens(rows)))
  writeFileSync(process.env.SCREENS_OUT!, out.join('\n'))
})
