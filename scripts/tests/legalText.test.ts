// 規約 3 冊の文の読み取りと、置いてある文の決まり。実行: npm run test:units
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PRIVACY_DOCUMENT } from '../../src/content/legal/privacy'
import { SUPPORTER_TERMS_DOCUMENT } from '../../src/content/legal/supporterTerms'
import { TERMS_DOCUMENT } from '../../src/content/legal/terms'
import { legalArticleId, legalBlocks, legalSpans, type LegalDocument, type LegalEntry, type LegalPath } from '../../src/lib/domain/legalText'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

const DOCS: { path: LegalPath; doc: LegalDocument; version: string }[] = [
  { path: '/terms', doc: TERMS_DOCUMENT, version: CURRENT_TERMS_VERSION },
  { path: '/supporter-terms', doc: SUPPORTER_TERMS_DOCUMENT, version: CURRENT_SUPPORTER_TERMS_VERSION },
  { path: '/privacy', doc: PRIVACY_DOCUMENT, version: CURRENT_PRIVACY_VERSION },
]
const strings = (entries: readonly LegalEntry[]) => entries.flatMap((e) => (typeof e === 'string' ? [e] : [...e.columns, ...e.rows.flat()]))
const allStrings = (d: LegalDocument) => [d.title, ...d.dates, ...strings(d.preamble), ...d.articles.flatMap((a) => [a.heading, ...strings(a.body)]), ...d.closing]

test('項の中の箇条書きと、そのあとに続く文を分ける', () => {
  assert.deepEqual(legalBlocks(['はじめに', '3　次の方法で入ります。\n・コード\n・LINE\n変えられます。']), [
    { kind: 'text', text: 'はじめに' },
    { kind: 'clause', number: '3', parts: [
      { kind: 'text', text: '次の方法で入ります。' },
      { kind: 'points', items: ['コード', 'LINE'] },
      { kind: 'text', text: '変えられます。' },
    ] },
  ])
})

test('「・」だけの段落は、すぐ前の項か箇条書きの続きにする', () => {
  assert.deepEqual(legalBlocks(['・前文の点', '・前文の点2', '1　次の場合', '・一つ目', '・二つ目', '2　次の項']), [
    { kind: 'points', items: ['前文の点', '前文の点2'] },
    { kind: 'clause', number: '1', parts: [{ kind: 'text', text: '次の場合' }, { kind: 'points', items: ['一つ目', '二つ目'] }] },
    { kind: 'clause', number: '2', parts: [{ kind: 'text', text: '次の項' }] },
  ])
})

test('ほかの 2 冊・お問い合わせフォーム・URL だけをリンクにする', () => {
  const links = (text: string, self: LegalPath) => legalSpans(text, self).filter((s) => s.href).map((s) => [s.text, s.href])
  assert.deepEqual(links('（プライバシーポリシー第13条2項）と「支え手向け利用規約」第7条', '/terms'), [
    ['プライバシーポリシー第13条2項', '/privacy#article-13'],
    ['「支え手向け利用規約」第7条', '/supporter-terms#article-7'],
  ])
  assert.deepEqual(links('支え手向け利用規約第5条の2', '/privacy'), [['支え手向け利用規約第5条の2', '/supporter-terms#article-5-2']])
  assert.deepEqual(links('この「支え手向け利用規約」は、利用規約に加えて', '/supporter-terms'), [['利用規約', '/terms']])
  assert.deepEqual(links('各社が公表しているプライバシーポリシーに従って', '/privacy'), [])
  assert.deepEqual(links('ページ（https://example.com/a/#b）は、お問い合わせフォームから', '/terms'), [
    ['https://example.com/a/#b', 'https://example.com/a/#b'],
    ['お問い合わせフォーム', '/contact'],
  ])
})

for (const { path, doc, version } of DOCS) {
  const ids = new Set(doc.articles.map((a) => legalArticleId(a.heading)))

  test(`${path}: 条に飛ぶ id が重ならず、項の番号が 1 から続く`, () => {
    assert.ok(!ids.has(undefined))
    assert.equal(ids.size, doc.articles.length)
    for (const a of doc.articles) {
      const numbers = legalBlocks(a.body).flatMap((b) => (b.kind === 'clause' ? [Number(b.number)] : []))
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), a.heading)
    }
  })

  test(`${path}: 表の欄の数がそろい、リンクにしても文字が変わらない`, () => {
    for (const e of doc.articles.flatMap((a) => a.body)) {
      if (typeof e !== 'string') for (const row of e.rows) assert.equal(row.length, e.columns.length, row[0])
    }
    for (const s of allStrings(doc)) assert.equal(legalSpans(s, path).map((x) => x.text).join(''), s)
  })

  test(`${path}: リンク先の条がある`, () => {
    for (const { href } of allStrings(doc).flatMap((s) => legalSpans(s, path))) {
      const [target, id] = href?.split('#') ?? []
      const other = DOCS.find((d) => d.path === target)
      if (other && id) assert.ok(other.doc.articles.some((a) => legalArticleId(a.heading) === id), href)
    }
  })

  test(`${path}: 作業用の書き込みが残っておらず、版と施行日がそろう`, () => {
    for (const s of allStrings(doc)) assert.doesNotMatch(s, /【|】|改定案|読み合わせ|・・・/)
    const [, y, m, d] = /^施行日：(\d+)年(\d+)月(\d+)日$/m.exec(doc.dates.join('\n')) ?? []
    assert.equal(version.replace(/-draft\d*$/, ''), `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`)
  })
}
