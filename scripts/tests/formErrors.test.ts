// 長い入力の画面: 誤りがあるまま送ろうとすると、最初の誤りの欄まで動いて、その欄が選ばれること。直すと、次の誤りの欄に進むこと。
// 誤りの文が、送るボタンから離れた所に出るだけだと、押しても何も起きないように見える(登録で止まる)。
// 本物の画面の部品を、押しながら描く(clickable.ts)。文の代わりに鍵を並べる。実行: npm run test:units
import { mount, type Host } from './clickable'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, Fragment, type ReactNode } from 'react'
import { stubModules } from './apiOnPostgres'

const translate = (namespace: string) => {
  const t = (key: string) => `[${namespace}.${key}]`
  return Object.assign(t, { rich: t })
}
const translators = new Map<string, ReturnType<typeof translate>>()
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
class ApiError extends Error { constructor(public status: number, public code?: string) { super('api') } }

let calls: { path: string; json: unknown }[] = []
let get: (path: string) => unknown = () => ({})
let refuseWith: string | null = null
let search = ''
let session: Record<string, unknown> = {}
let me: Record<string, unknown> = {}
const router = { replace: () => undefined, push: () => undefined }
const apiFetch = async (path: string, o: { method?: string; json?: unknown } = {}) => {
  if (!o.method) return get(path)
  calls.push({ path, json: o.json })
  if (refuseWith) throw new ApiError(400, refuseWith)
  return {}
}
stubModules({
  'server-only': {},
  '@/lib/client/api': { apiFetch, ApiError },
  '@/lib/supabase/client': { supabase: { auth: {} } },
  'next-intl': { useTranslations: (n: string) => translators.get(n) ?? translators.set(n, translate(n)).get(n), useLocale: () => 'ja' },
  'next/navigation': { useSearchParams: () => new URLSearchParams(search) },
  '@/i18n/navigation': { Link: box, useRouter: () => router, usePathname: () => '/' },
  '@/lib/client/lineLogin': { LINE_ENABLED: false, lineLoginParams: () => ({}), useOfferLineLogin: () => false, startLineReauth: async () => undefined },
  '@/lib/client/googleLogin': { useGoogleLoginMode: () => 'none', setGoogleTried: () => undefined },
  '@/lib/client/pendingCode': { clearPendingCode: () => undefined, readPendingCode: () => null, savePendingCode: () => undefined },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: (me: unknown) => ReactNode }) => children(me), OptionalMe: ({ children }: { children: (me: unknown) => ReactNode }) => children(me), SessionTrouble: () => null },
  '@/components/app/SessionProvider': { useReadyMe: () => me, useSession: () => session },
  '@/components/app/AppShell': { AppFrame: box, AppHeader: () => null },
  '@/components/app/Turnstile': { Turnstile: () => null, TurnstileTrouble: () => null, useTurnstile: () => ({ turnstileRef: { current: null }, getToken: async () => null }) },
  '@/components/app/GoogleLogin': { GoogleLogin: () => null }, '@/components/app/LineLoginButton': { LineLoginButton: () => null },
  '@/components/coordinator/CoordinatorPage': { CoordinatorPage: ({ children }: { children: (face: unknown) => ReactNode }) => children({ key: 'org:o1' }), coordinatorHref: () => '' },
  '@/components/consult/WriteFlow': { WriteFlow: ({ organizationStep }: { organizationStep: (a: unknown) => ReactNode }) => organizationStep({ send: async () => true, busy: false }) },
  '@/lib/client/textSize': { useTextSize: () => ['normal', () => undefined] }, '@/lib/client/storedValue': { useStoredValue: () => [null, () => undefined] },
  '@/components/app/EmailChange': { EmailChange: () => null, LINE_ROW_ID: '' }, '@/components/app/MfaGate': { MfaGate: () => null },
  '@/components/support/OrgPhotoEditor': { OrgPhotoEditor: () => null }, '@/components/support/Invitations': { Invitations: () => null },
  '@/components/support/DirectoryCandidates': { DirectoryCandidates: () => null, useClaimCandidates: () => ({ candidates: [], reload: () => undefined }) },
})
Object.assign(globalThis, {
  document: { addEventListener: () => undefined, removeEventListener: () => undefined },
  window: { location: { search: '', pathname: '/', origin: '', hash: '' }, sessionStorage: { getItem: () => null, removeItem: () => undefined, setItem: () => undefined }, localStorage: { getItem: () => null, setItem: () => undefined }, addEventListener: () => undefined, removeEventListener: () => undefined },
  fetch: async (path: string) => ({ ok: true, json: async () => ({ regions: String(path).includes('regions') ? [{ code: 'JP-13', name_local: '東京都', name_en: 'Tokyo' }] : [], municipalities: [{ code: '13101', name: '見本市', kind: 'CITY' }] }) }),
})

const page = async (path: string) => ((await import(`../../src/app/[locale]/${path}page`)) as { default: (p: never) => ReactNode }).default
type Screen = ReturnType<typeof mount>
const open = async (path: string, id?: string) => {
  const m = mount(createElement(await page(path) as (p: { params?: unknown }) => ReactNode, id ? { params: { value: { id } } } : {}))
  await m.settle()
  return m
}

// 欄の名前(label の中の文・選ぶ所のまとまりの aria-label)で探す
const textOf = (n: Host | string): string => (typeof n === 'string' ? n : n.children.map(textOf).join(''))
const isField = (h: Host) => ['input', 'select', 'textarea'].includes(h.tag)
const inside = (h: Host): Host[] => h.children.flatMap((c) => (typeof c === 'string' ? [] : [c, ...inside(c)]))
const fieldNamed = (m: Screen, name: string): Host => {
  const label = m.all((h) => h.tag === 'label' && textOf(h).includes(name))[0]
  const group = m.all((h) => (h.props.role === 'radiogroup' && (h.props['aria-label'] === name || textOf(h).includes(name))))[0]
  const found = label ? inside(label).find(isField) : group && inside(group).find((h) => isField(h) || h.tag === 'button')
  if (!found) throw new Error(`欄がない: ${name}`)
  return found
}
const write = async (m: Screen, name: string, change: { value?: string; checked?: boolean }) => { const target = fieldNamed(m, name); await m.fill((h) => h === target, change) }
const pick = async (m: Screen, name: string) => { (fieldNamed(m, name).props.onClick as () => void)(); await m.settle() }
// 送ろうとすると、その欄が選ばれ、画面もそこへ動く。誤りの文が読み上げにも結び付いている。API は呼ばない
const stopsAt = async (m: Screen, button: string, name: string, error: string) => {
  await m.press(button)
  const wrong = m.all((h) => h.props['aria-invalid'] === true)[0]
  const field = fieldNamed(m, name)
  assert.ok(wrong && (wrong === field || inside(wrong).includes(field)), `${name}: 誤りの印がない`)
  assert.equal(m.focused(), wrong, `${name}: 選ばれていない`)
  assert.equal(m.scrolledTo(), wrong, `${name}: 画面が動かない`)
  const described = m.all((h) => h.props.id !== undefined && h.props.id === wrong.props['aria-describedby'])[0]
  const label = m.all((h) => h.tag === 'label' && inside(h).includes(wrong))[0]
  assert.ok([described, label].some((h) => h && textOf(h).includes(error)), `${name}: 誤りの文 ${error} が欄に付いていない`)
  assert.deepEqual(calls, [])
}

beforeEach(() => {
  calls = []; refuseWith = null; search = ''; get = () => ({})
  me = { onboarded: true, email: 'a@example.com', person: { id: 'u1', displayName: '見本', age: 40, country: 'JP', regionCode: 'JP-13', municipalityCode: null, role: 'PERSON', locale: 'ja' }, loginMethods: ['email'], faces: { organizations: [], individual: null }, coordinatorApplicationsOpen: true, recruitmentsOpen: true }
  session = { state: { status: 'ready', me }, session: null, mode: 'consult', refresh: async () => undefined, signOut: async () => undefined }
})

const P = '[app.profile'
test('はじめる: 呼び名 → 年齢 → 同意の順に、直していない最初の欄へ動く', async () => {
  session.state = { status: 'needsOnboarding' }
  const m = await open('start/')
  const go = '[app.start.finish]'
  // 同意に印を付けて、呼び名と年齢が空のまま押す(登録で止まっていた形)
  await write(m, '[app.consent.agree]', { checked: true })
  await stopsAt(m, go, `${P}.displayName]`, `${P}.displayNameError]`)
  await write(m, `${P}.displayName]`, { value: '見本' })
  await stopsAt(m, go, `${P}.age]`, `${P}.ageError]`)
  await write(m, `${P}.age]`, { value: '30' })
  await write(m, '[app.consent.agree]', { checked: false })
  await stopsAt(m, go, '[app.consent.agree]', '[app.start.agreeRequired]')
  await write(m, '[app.consent.agree]', { checked: true })
  await m.press(go)
  assert.deepEqual(calls.map((c) => c.path), ['/api/me'])
})

test('お問い合わせ: 名前 → メール → 種類 → 内容', async () => {
  session.state = { status: 'anonymous' }
  const m = await open('contact/')
  const go = '[app.contact.submit]'
  for (const [field, value, error] of [['name', '見本', 'name'], ['email', 'a@example.com', 'email'], ['category', 'その他', 'category'], ['message', '本文', 'message']]) {
    await stopsAt(m, go, `[app.contact.${field}]`, `[app.contact.errors.${error}]`)
    await write(m, `[app.contact.${field}]`, { value })
  }
  await m.press(go)
  assert.deepEqual(calls.map((c) => c.path), ['/api/contact'])
})

test('個人の支え手の登録: 本名 → 申告と同意', async () => {
  const m = await open('support/join/')
  const go = '[support.join.registerIndividual]'
  await stopsAt(m, go, '[support.join.realName]', '[support.join.realNameRequired]')
  await write(m, '[support.join.realName]', { value: '見本 花子' })
  await stopsAt(m, go, '[support.terms.adult]', '[support.join.agreeRequired]')
  await write(m, '[support.terms.adult]', { checked: true })
  await stopsAt(m, go, '[support.terms.agree]', '[support.join.agreeRequired]')
  await write(m, '[support.terms.agree]', { checked: true })
  await m.press(go)
  assert.deepEqual(calls.map((c) => c.path), ['/api/support/profile'])
})

test('支援団体の申し込み: 団体の名前 → 法人番号 → 活動地域 → 6 つの点 → 申告と同意', async () => {
  search = 'invite=x'
  const m = await open('support/join/')
  const go = '[support.join.apply]'
  await write(m, '[support.join.corporateNumber]', { value: '12' })
  await stopsAt(m, go, '[support.join.orgName]', '[support.join.orgNameRequired]')
  await write(m, '[support.join.orgName]', { value: '見本の団体' })
  await stopsAt(m, go, '[support.join.corporateNumber]', '[support.join.corporateNumberInvalid]')
  await write(m, '[support.join.corporateNumber]', { value: '' })
  await stopsAt(m, go, '[support.join.areas]', '[support.join.areasRequired]')
  await pick(m, '[support.join.areas]')
  for (const check of ['care', 'imagine', 'consulteeFirst', 'activity', 'direct', 'barriers']) {
    await stopsAt(m, go, `[support.join.checks.${check}.statement]`, '[support.join.checkRequired]')
    await pick(m, `[support.join.checks.${check}.statement]`)
  }
  await stopsAt(m, go, '[support.terms.adult]', '[support.join.agreeRequired]')
})

test('代理の登録: 呼び名 → 18歳未満か → 国 → 相談の内容', async () => {
  const m = await open('support/proxy/')
  const go = '[support.proxy.submit]'
  await write(m, '[support.proxy.consent]', { checked: true })
  await write(m, '[support.proxy.country]', { value: '' })
  await stopsAt(m, go, '[support.proxy.name]', '[support.proxy.nameRequired]')
  await write(m, '[support.proxy.name]', { value: '見本' })
  await stopsAt(m, go, '[support.proxy.minor]', '[support.proxy.minorRequired]')
  await pick(m, '[support.proxy.minor]')
  await stopsAt(m, go, '[support.proxy.country]', `${P}.countryError]`)
  await write(m, '[support.proxy.country]', { value: 'JP' })
  await stopsAt(m, go, '[support.proxy.words]', '[support.proxy.wordsRequired]')
})

test('会社・地域の登録: 名前', async () => {
  const m = await open('consult/org/')
  await stopsAt(m, '[consult.org.registerAndSend]', '[consult.org.companyName]', '[consult.org.nameRequired]')
})

test('コーディネーターの申し込み: 団体名 → 市区町村 → 窓口 → 同意', async () => {
  get = () => ({ plans: {}, organizations: [], terms: { version: '1', url: 'https://example.com' } })
  const m = await open('support/join/coordinator/')
  const go = '[support.coordinator.apply.submit]'
  const c = (key: string) => `[support.coordinator.${key}]`
  await stopsAt(m, go, c('apply.name'), c('apply.requiredName'))
  await write(m, c('apply.name'), { value: '見本市' })
  await stopsAt(m, go, c('apply.prefecture'), c('apply.requiredMunicipality'))
  await write(m, c('apply.prefecture'), { value: 'JP-13' })
  await stopsAt(m, go, c('apply.city'), c('apply.requiredMunicipality'))
  await write(m, c('apply.city'), { value: '13101' })
  await stopsAt(m, go, c('contract.department'), c('apply.requiredDepartment'))
  await write(m, c('contract.department'), { value: '見本課' })
  await stopsAt(m, go, c('contract.person'), c('apply.requiredPerson'))
  await write(m, c('contract.person'), { value: '見本' })
  await stopsAt(m, go, c('contract.email'), '[app.start.emailInvalid]')
  await write(m, c('contract.email'), { value: 'a@example.com' })
  await stopsAt(m, go, '[support.terms.adult]', c('apply.requiredTerms'))
  await write(m, '[support.terms.adult]', { checked: true })
  await write(m, '[support.terms.agree]', { checked: true })
  await stopsAt(m, go, c('terms.agree'), c('terms.required'))
})

test('マイページ・担当のチーム・手伝いの募集・団体の SNS も、最初の誤りの欄へ動く', async () => {
  const profile = await open('me/')
  await profile.press('[app.me.edit]')
  await write(profile, `${P}.displayName]`, { value: '' })
  await stopsAt(profile, '[app.me.save]', `${P}.displayName]`, `${P}.displayNameError]`)
  // 取りやめて開き直したら、前の誤りは出さない
  await profile.press('[app.me.cancel]')
  await profile.press('[app.me.edit]')
  assert.equal(profile.all((h) => h.props['aria-invalid'] === true).length, 0)

  get = () => ({ role: 'OWNER', orgType: 'INTERMEDIARY', teams: [], members: [], contract: null, mailEnabled: true })
  const team = await open('support/coordinator/settings/')
  await team.press('[support.coordinator.settings.addTeam]')
  await stopsAt(team, '[support.coordinator.save]', '[support.coordinator.settings.teamName]', '[support.coordinator.settings.nameRequired]')
  await write(team, '[support.coordinator.settings.teamName]', { value: '見本' })
  await stopsAt(team, '[support.coordinator.save]', '[support.coordinator.settings.region]', '[support.coordinator.settings.assignmentRequired]')

  const { RecruitmentForm } = await import('../../src/components/support/recruitTeam')
  const form = mount(createElement(RecruitmentForm, { submitText: '出す', onSubmit: async () => undefined }))
  await form.settle()
  const submit = async () => { (form.all((h) => h.tag === 'form')[0].props.onSubmit as (e: unknown) => void)({ preventDefault: () => undefined }); await form.settle() }
  await submit()
  assert.equal(form.focused()?.props.id, fieldNamed(form, '[support.recruit.field.title]').props.id)
  const today = new Date(Date.now() + 9 * 3_600_000 + 86_400_000 * 3).toISOString().slice(0, 10)
  for (const [name, value] of [['title', '見本'], ['heldOn', today], ['startsAt', '10:00'], ['endsAt', '11:00'], ['capacity', '1'], ['applyBy', today], ['region', 'JP-13'], ['place', '見本の場所'], ['body', '本文']]) await write(form, `[support.recruit.field.${name}]`, { value })
  await submit()
  const paid = form.focused()
  assert.ok(paid && inside(paid).some((h) => h.props.name === 'paid'))

  get = () => ({ organization: { id: 'o1', display_id: 'O-1', name: '見本', org_type: 'NPO', vetting_status: 'APPROVED', bio: null, contact_email: null, population: null, supporter: true, listed: false, photoUrl: null, issue_areas: [], social_links: null }, areas: { country: 'JP', registered: true, nationwide: true, regionCodes: [] }, myRole: 'OWNER', members: [], invitations: [] })
  refuseWith = 'SOCIAL_WEBSITE'
  const org = await open('support/org/[id]/', 'o1')
  await org.press('[support.org.save]')
  assert.equal(org.focused()?.props.id, fieldNamed(org, '[support.org.socialFields.website]').props.id)
})
