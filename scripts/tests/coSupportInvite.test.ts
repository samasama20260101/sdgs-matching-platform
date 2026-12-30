// 共同支援の招待: 招かれた団体に、招いた団体の名前を出す(個人の支え手の本名は出さない)。招く団体の選択肢に、自分の団体を出さない。
// 本物の API と画面の部品を、DB だけ偽物にして通す。実行: npm run test:units
import { mount } from './clickable'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, Fragment, type ReactNode } from 'react'
import { callApi, stubModules } from './apiOnPostgres'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CASE = id(1), ORG = id(2), INVITER = id(3)
let mine: Record<string, unknown> = {}
const tables: Record<string, Record<string, unknown>[]> = {
  offers: [{ id: 'by-org', supporter_organization_id: INVITER, supporter_user_id: 'u1' }, { id: 'by-person', supporter_organization_id: null, supporter_user_id: 'u2' }],
  organizations: [{ id: INVITER, name: '見本の相談室' }, { id: ORG, name: '見本の団体' }],
  supporter_profiles: [{ user_id: 'u2', real_name: '見本 太郎' }],
}
const from = (table: string) => {
  let rows = tables[table] ?? []
  const q = {
    select: () => q, order: () => q,
    eq: (k: string, v: unknown) => { rows = rows.filter((r) => !(k in r) || r[k] === v); return q },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return q
}
const item = { id: CASE, status: 'MATCHED', subjectType: 'COMPANY', subjectName: '見本の会社', areaGoals: [], indicators: [], waitingHours: 1, canOffer: false, title: '題' }
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
const t = (key: string, values: object = {}) => `[${[key, ...Object.values(values)].join(' ')}]`
const params = new URLSearchParams(`face=org:${ORG}`)
let get: () => unknown = () => ({})
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { from } },
  '@/lib/server/supportAuth': { requireFace: async () => ({ userId: 'me', rf: { face: { kind: 'ORGANIZATION', organizationId: ORG } } }) },
  '@/lib/server/supportCases': { loadSupportCase: async () => ({ item, caseRow: { id: CASE, description_free: '本文' }, mine }) },
  '@/lib/server/orgAccess': { myOrgRole: async () => 'OWNER' },
  '@/lib/server/caseAddenda': { loadAddenda: async () => [], loadOutcome: async () => null },
  '@/lib/client/api': { apiFetch: async () => get(), ApiError: class extends Error {} },
  'next-intl': { useTranslations: () => t, useLocale: () => 'ja' },
  'next/navigation': { useSearchParams: () => params },
  '@/i18n/navigation': { Link: box },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: () => ReactNode }) => children() },
  '@/components/app/AppShell': { AppFrame: box },
  '@/components/thread/Thread': { Thread: () => null },
})
Object.assign(globalThis, {
  document: { addEventListener: () => undefined, removeEventListener: () => undefined },
  fetch: async () => ({ json: async () => ({ supporters: [{ id: ORG, organization_name: '見本の団体' }, { id: INVITER, organization_name: '見本の相談室' }] }) }),
})
const offer = (status: string, invitedBy: string | null) => ({ id: 'o1', status, message: '一緒に支援しませんか', accepted_order: status === 'ACCEPTED' ? 1 : null, supporter_user_id: 'me', supporter_organization_id: ORG, invited_by_offer_id: invitedBy })
const detail = async () => (await callApi('support/cases/[id]', 'GET', { params: { id: CASE }, query: `?face=org:${ORG}` })).body
async function open() {
  const body = await detail()
  get = () => body
  const { default: Page } = await import('../../src/app/[locale]/support/cases/[id]/page')
  const m = mount(createElement(Page as unknown as (p: { params: unknown }) => ReactNode, { params: { value: { id: CASE } } }))
  await m.settle()
  return m
}

test('招かれた団体に、招いた団体の名前が出る。個人の支え手が招いたときは、本名を返さず、これまでの文にする', async () => {
  mine = offer('INVITED', 'by-org')
  assert.ok((await open()).text().includes('[invitationFrom 見本の相談室]'))
  mine = offer('INVITED', 'by-person')
  assert.ok(!JSON.stringify(await detail()).includes('太郎'))
  assert.ok((await open()).text().includes('[invitation]'))
  // 招かれていない申し出では、何も足さない
  mine = offer('PENDING', null)
  assert.equal(((await detail()).myOffer as { invitedByName: unknown }).invitedByName, null)
})

test('招く団体の選択肢に、自分の団体は出ない', async () => {
  mine = offer('ACCEPTED', null)
  const m = await open()
  await m.press('[invite]')
  const values = m.all((h) => h.tag === 'option').map((h) => h.props.value)
  assert.ok(values.includes(INVITER))
  assert.ok(!values.includes(ORG))
})
