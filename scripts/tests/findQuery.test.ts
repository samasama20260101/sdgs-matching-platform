// 「探す」で相談を開いて「戻る」と、絞り込みと「もっと見る」で開いた分が元に戻ること。実行: npm run test:units
import { mount, type Host } from './clickable'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import React, { createElement, Fragment, type ReactNode } from 'react'
import { stubModules } from './apiOnPostgres'
import { findQueryText, parseFindQuery, SHOWN_MAX, type FindQuery } from '../../src/lib/domain/findQuery'

const SUBJECTS = ['PERSON', 'COMPANY', 'COMMUNITY'] as const
const read = (text: string, subjects: readonly (typeof SUBJECTS)[number][] = SUBJECTS) => parseFindQuery(new URLSearchParams(text), subjects)
const EMPTY: FindQuery = { tab: 'cases', subject: null, category: null, localOnly: false, involvement: 'notOffered', shown: 0 }

test('絞り込みを URL に書いて読み戻すと、同じになる。何も選んでいなければ何も書かない', () => {
  assert.equal(findQueryText(EMPTY), '')
  assert.deepEqual(read(''), EMPTY)
  const q: FindQuery = { tab: 'cases', subject: 'COMPANY', category: 8, localOnly: true, involvement: 'all', shown: 100 }
  assert.deepEqual(read(findQueryText(q)), q)
})

test('URL から読むのは決まった選択肢だけ。選べない種類・ない番号・大きすぎる件数は読まない', () => {
  assert.deepEqual(read('?subject=X&category=99&involvement=x&shown=-1&local=yes&q=自由な言葉'), EMPTY)
  assert.equal(read('?category=8').category, null)
  assert.equal(read('?subject=PERSON&category=1', ['COMPANY']).subject, null)
  assert.equal(read('?shown=999999').shown, SHOWN_MAX)
  // 書く名前も決まった物だけ(自由な言葉・団体や相談の id を置かない)
  assert.deepEqual([...new URLSearchParams(findQueryText({ tab: 'recruitments', subject: 'PERSON', category: 1, localOnly: true, involvement: 'mine', shown: 50 })).keys()], ['tab', 'subject', 'category', 'local', 'involvement', 'shown'])
})

// ここから、本物の画面。URL と履歴は、ブラウザの代わりの物を使う
// Next と同じく、履歴の URL が替わったら描き直す
const pokes = new Set<(f: (n: number) => number) => void>()
const location = { pathname: '/support/find', search: '' }
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
const face = { key: 'org:o1', kind: 'ORGANIZATION', approved: true }
let hold: Promise<void> | null = null
const t = (key: string, values: object = {}) => `[${key}${Object.values(values).map((v) => ` ${String(v)}`).join('')}]`
stubModules({
  'next-intl': { useTranslations: () => t, useLocale: () => 'ja' },
  'next/navigation': { useSearchParams: () => { pokes.add(React.useState(0)[1]); return new URLSearchParams(location.search) } },
  '@/lib/client/api': { apiFetch: async (path: string) => {
    if (hold) await hold
    const q = new URL(path, 'http://x').searchParams
    const total = q.get('subject') ? 120 : 130
    const offset = Number(q.get('offset') ?? 0)
    const cases = Array.from({ length: Math.min(50, total - offset) }, (_, i) => ({ id: `${q.get('subject') ?? 'all'}${offset + i}` }))
    return { cases, lockedCount: 0, hasMore: offset + cases.length < total, nextOffset: offset + cases.length }
  } },
  '@/components/app/AppShell': { AppFrame: box },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: () => ReactNode }) => children() },
  '@/components/app/SessionProvider': { useReadyMe: () => ({}) },
  '@/components/app/ButtonLink': { ButtonLink: () => null },
  '@/components/support/CaseRow': { CaseColumns: () => null, CaseHero: () => createElement('li', { title: 'case' }), CaseRow: () => createElement('li', { title: 'case' }) },
  '@/components/support/formParts': {
    Check: ({ onChange, checked }: { onChange: (v: boolean) => void; checked: boolean }) => createElement('input', { type: 'checkbox', checked, onChange: (e: { target: { checked: boolean } }) => onChange(e.target.checked) }),
    Choices: ({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) => createElement('select', { name, value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) }),
  },
  '@/components/support/recruit': { FindRecruitments: () => null },
  '@/components/support/useFace': { FacePicker: () => null, useFace: () => ({ options: [face], current: face, choose: () => undefined }) },
})
let scrolled: number[] = []
const history = { state: null as unknown, replaceState: (state: unknown, _: string, url?: string) => { history.state = state; if (url) location.search = new URL(url, 'http://x').search; pokes.forEach((poke) => poke((n) => n + 1)) } }
Object.assign(globalThis, { window: { location, history, scrollY: 0, scrollTo: (_: number, y: number) => { scrolled.push(y) } } })

const open = async () => {
  const { default: Page } = (await import('../../src/app/[locale]/support/find/page')) as { default: () => ReactNode }
  const m = mount(createElement(Page))
  await m.settle()
  return m
}
const rows = (m: ReturnType<typeof mount>) => m.all((h) => h.props.title === 'case').length
const valueOf = (m: ReturnType<typeof mount>, match: (h: Host) => boolean) => { const h = m.all(match)[0]; return h.props.checked ?? h.props.value }
const named = (name: string) => (h: Host) => h.props.name === name
const isLocal = (h: Host) => h.props.type === 'checkbox'
beforeEach(() => { scrolled = []; hold = null; location.search = ''; history.state = null; Object.assign(window, { scrollY: 0 }) })

test('絞り込み・開いた件数・見ていた位置が、戻ったときに元のまま', async () => {
  const m = await open()
  assert.equal(rows(m), 50)
  await m.fill(named('subject'), { value: 'COMPANY' })
  await m.fill(isLocal, { checked: true })
  await m.fill(named('involvement'), { value: 'all' })
  await m.press('[loadMore]')
  await m.press('[loadMore]')
  assert.equal(rows(m), 120)
  // 相談を開く(一覧の中のどこを押しても、いまの位置を覚える)
  Object.assign(window, { scrollY: 4321 })
  ;(m.all((h) => h.props.onClickCapture !== undefined)[0].props.onClickCapture as () => void)()
  m.unmount()

  const back = await open()
  await back.settle()
  assert.deepEqual([valueOf(back, named('subject')), valueOf(back, isLocal), valueOf(back, named('involvement')), rows(back)], ['COMPANY', true, 'all', 120])
  assert.deepEqual(scrolled, [4321])
})

test('絞り込みを変えると、最初の 50 件に戻る。続きを読んでいるあいだに変えたら、届いた続きを混ぜない', async () => {
  const m = await open()
  await m.press('[loadMore]')
  assert.ok(location.search.includes('shown=100'))
  let release = () => undefined as void
  hold = new Promise((resolve) => { release = resolve })
  await m.press('[loadMore]')
  hold = null
  await m.fill(named('subject'), { value: 'COMPANY' })
  release()
  await m.settle()
  assert.equal(rows(m), 50)
  assert.equal(location.search, '?subject=COMPANY')
})
