// 解決したあとの経過を書く入口(src/lib/caseOutcomeOpen.ts)。閉じている環境では、相談の画面が、経過の欄を入れる前と同じであること。実行: npm run test:units
// API・要約・運営への知らせが動かないことは caseOutcomeDb.test.ts が見る
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { stubModules } from './apiOnPostgres'
import { caseOutcomeOpen } from '../../src/lib/caseOutcomeOpen'

test('開くのは「true」のときだけ。設定がなければ閉じている', () => {
  for (const [value, open] of [[undefined, false], ['', false], ['false', false], ['1', false], ['TRUE', false], ['true', true], [' true\n', true]] as const) assert.equal(caseOutcomeOpen({ CASE_OUTCOME_OPEN: value }), open, String(value))
})

test('Staging は wrangler.jsonc で開け、本番の設定には書かない(本番は規約の改定のあとに Secret で開ける。docs/operations.md §5.11)', () => {
  const [staging, production] = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8').split('"production": {')
  assert.match(staging, /"CASE_OUTCOME_OPEN": "true"/)
  assert.doesNotMatch(production, /"CASE_OUTCOME_OPEN"/)
})

test('設定を読むのはサーバーだけで、画面は /api/me の値を使う', () => {
  const src = join(process.cwd(), 'src')
  const users = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && readFileSync(join(src, f), 'utf8').includes('@/lib/caseOutcomeOpen')).sort()
  assert.deepEqual(users, ['app/api/cases/[id]/actions/route.ts', 'app/api/me/route.ts', 'lib/server/caseKnowledge.ts'])
})

// 相談の画面を、本物の部品で描く。文の代わりに鍵を並べる
const translate = (namespace: string) => (key: string) => `[${namespace}.${key}]`
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
let me: Record<string, unknown> = {}
let payload: unknown = null
React.useLayoutEffect = () => undefined
stubModules({
  'server-only': {},
  '@/lib/client/api': { apiFetch: async () => ({}), ApiError: class extends Error {} },
  'next-intl': { useTranslations: translate, useLocale: () => 'ja' },
  'next/navigation': { useSearchParams: () => new URLSearchParams() },
  '@/i18n/navigation': { Link: box, useRouter: () => ({}), usePathname: () => '/' },
  '@/lib/client/useLoad': { useLoad: () => ({ data: payload, error: null, reload: async () => undefined }) },
  '@/lib/client/usePrivateImages': { usePrivateImages: () => new Map(), facePhotoPath: () => '' },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: (me: unknown) => ReactNode }) => children(me) },
  '@/components/app/SessionProvider': { useReadyMe: () => me, useSession: () => ({}) },
  '@/components/app/AppShell': { AppFrame: box }, '@/components/thread/Thread': { Thread: () => '[やりとり]' },
})
async function screen(open: boolean, c: Record<string, unknown>): Promise<string[]> {
  me = open ? { caseOutcomeOpen: true } : {}
  payload = {
    canDecide: true, viaProxy: false,
    case: {
      id: 'c1', displayId: 'C-1', title: '題', status: 'MATCHED', subjectType: 'PERSON', subjectName: null, description: '本文', addenda: [], outcome: null, indicators: [], indicatorTexts: [], since: null, wish: null,
      isMinor: false, urgent: false, createdAt: '2026-12-01T00:00:00Z', supporterResolvedAt: '2026-12-20T00:00:00Z', resolvedAt: null, regionCode: 'JP-13', country: 'JP', acceptedCount: 1, stoppedSupporter: null, maxSupporters: 3, referrals: [], thanked: false, canThank: true,
      offers: [{ id: 'o1', status: 'ACCEPTED', kind: 'ORGANIZATION', name: '見本の団体', withdrawn: false, photoUrl: null, facePhoto: false, orgType: 'NPO', approved: true, phoneVerified: false, remoteOk: false, message: '', acceptedOrder: 1, invitedByName: null, createdAt: '2026-12-02T00:00:00Z' }],
      ...c,
    },
  }
  const { default: Page } = (await import('../../src/app/[locale]/cases/[id]/page')) as { default: (p: { params: Promise<{ id: string }> }) => ReactElement }
  const params = Object.assign(Promise.resolve({ id: 'c1' }), { status: 'fulfilled', value: { id: 'c1' } })
  return [...renderToStaticMarkup(createElement(Page, { params })).replace(/<[^>]*>/g, ' ').matchAll(/\[([^\]]+)\]/g)].map((m) => m[1])
}
// 経過の欄を入れる前(PR #278 の前の dev = 621cdafe)の画面を、このテストと同じように描いて並んだ鍵
const TOP = ['consult.case.home', ...['written', 'delivered', 'offers', 'together', 'resolved'].map((k) => `consult.case.steps.${k}`)]
const WORDS = ['very_satisfied', 'quick_response', 'sincere_support', 'problem_solved', 'grateful_partner'].map((k) => `sdgs.badge.${k}`)
const BEFORE = {
  asking: [...TOP, 'consult.resolve.title', 'consult.resolve.thanks', ...WORDS, 'consult.resolve.confirm', 'consult.resolve.notYet', 'consult.case.together', 'consult.offers.lead', 'やりとり', 'consult.case.whatYouWrote'],
  resolved: [...TOP, 'consult.case.resolved', 'consult.resolve.thanksLaterTitle', 'consult.resolve.thanksLaterLead', ...WORDS, 'consult.resolve.thanksSend', 'consult.case.togetherDone', 'consult.offers.lead', 'やりとり', 'consult.case.whatYouWrote'],
}

test('閉じている環境では、解決を確かめる画面と解決のあとの画面に、経過の欄を入れる前と同じ物が同じ順に並ぶ', async () => {
  const asking = await screen(false, {})
  const resolved = await screen(false, { status: 'RESOLVED', resolvedAt: '2026-12-21T00:00:00Z' })
  assert.deepEqual({ asking, resolved }, BEFORE)
  // 開けている環境で増えるのは、経過の欄だけ
  const without = (keys: string[]) => keys.filter((k) => !k.startsWith('consult.outcome'))
  const askingOpen = await screen(true, {}), resolvedOpen = await screen(true, { status: 'RESOLVED', resolvedAt: '2026-12-21T00:00:00Z' })
  assert.ok(askingOpen.includes('consult.outcome.writeOptional') && resolvedOpen.includes('consult.outcome.write'))
  assert.deepEqual([without(askingOpen), without(resolvedOpen)], [asking, resolved])
})
