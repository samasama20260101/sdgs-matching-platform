// 操作が済んだことの知らせ: 済むと欄や画面が消える操作で、済んだことが画面と読み上げで 1 回だけ伝わること。失敗したときは、済んだと出さないこと。
// 本物の画面の部品を、押しながら描く(clickable.ts)。文の代わりに鍵を並べる。実行: npm run test:units
import { mount, type Host } from './clickable'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, Fragment, type ReactNode } from 'react'
import { stubModules } from './apiOnPostgres'

const translate = (namespace: string) => {
  const t = (key: string, values: object = {}) => `[${namespace}.${key}${Object.values(values).map((v) => ` ${String(v)}`).join('')}]`
  return Object.assign(t, { rich: t })
}
const translators = new Map<string, ReturnType<typeof translate>>()
const box = ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children)
class ApiError extends Error { constructor(public status: number, public code?: string) { super('api') } }

type Call = { path: string; method: string; json: Record<string, unknown> | undefined }
let calls: Call[] = []
let moves: string[] = []
// 書き込みの API が断るか
let refuse = false
let get: (path: string) => unknown = () => ({})
let write: (c: Call) => unknown = () => ({})
let session: Record<string, unknown> = {}
let me: Record<string, unknown> = {}
const router = { replace: (to: string) => { moves.push(to) }, push: (to: string) => { moves.push(to) } }
const apiFetch = async (path: string, o: { method?: string; json?: Record<string, unknown> } = {}) => {
  if (!o.method) return get(path)
  const call = { path, method: o.method, json: o.json }
  calls.push(call)
  if (refuse) throw new ApiError(500)
  return write(call)
}
const params = new URLSearchParams()
stubModules({
  'server-only': {},
  '@/lib/client/api': { apiFetch, ApiError },
  '@/lib/supabase/client': { supabase: { auth: { updateUser: async () => ({ error: null }), verifyOtp: async () => ({ error: null }) } } },
  'next-intl': { useTranslations: (n: string) => translators.get(n) ?? translators.set(n, translate(n)).get(n), useLocale: () => 'ja' },
  'next/navigation': { useSearchParams: () => params },
  '@/i18n/navigation': { Link: box, useRouter: () => router, usePathname: () => '/' },
  '@/lib/client/usePrivateImages': { usePrivateImages: () => new Map(), facePhotoPath: () => '' },
  '@/lib/client/lineLogin': { startLineReauth: async () => undefined, takeSuccessors: () => ({}) },
  '@/components/app/RequireMe': { RequireMe: ({ children }: { children: (me: unknown) => ReactNode }) => children(me), SessionTrouble: () => null },
  '@/components/app/SessionProvider': { useReadyMe: () => me, useSession: () => session },
  '@/components/app/AppShell': { AppFrame: box }, '@/components/app/Footer': { Footer: () => null }, '@/components/i18n/LanguageSwitcher': { LanguageSwitcher: () => null },
  '@/components/thread/Thread': { Thread: () => null }, '@/components/consult/Referrals': { Referrals: () => null, AskedReferrals: () => null },
  '@/components/support/AreaPicker': { AreaPicker: () => null }, '@/components/support/ServiceAreaPicker': { ServiceAreaPicker: () => null, useRegions: () => [], isAreaChoiceComplete: () => true },
  '@/components/support/OrgPhotoEditor': { OrgPhotoEditor: () => null }, '@/components/support/DirectoryCandidates': { DirectoryCandidates: () => null, useClaimCandidates: () => ({ candidates: [], reload: () => undefined }) },
})
Object.assign(globalThis, { document: { addEventListener: () => undefined, removeEventListener: () => undefined }, window: { location: { search: '', pathname: '/auth/line' }, history: { state: null, replaceState: () => undefined }, sessionStorage: { getItem: () => null, removeItem: () => undefined } } })

// 画面の実行環境の外にある物を読むので、差し替えのあとで読み込む
const page = async (path: string) => ((await import(`../../src/app/[locale]/${path}page`)) as { default: (p: never) => ReactNode }).default
const open = async (path: string, id?: string) => {
  const m = mount(createElement(await page(path) as (p: { params?: unknown }) => ReactNode, id ? { params: { value: { id } } } : {}))
  await m.settle()
  return m
}
// 名前の文でなく、形で探して押す
const click = async (m: ReturnType<typeof mount>, match: (h: Host) => boolean) => { (m.all((h) => h.tag === 'button' && match(h))[0].props.onClick as () => void)(); await m.settle() }
const count = (text: string, part: string) => text.split(part).length - 1

beforeEach(() => {
  calls = []; moves = []; refuse = false
  get = () => ({}); write = () => ({})
  me = { onboarded: true, person: { id: 'u1', age: 40, country: 'JP', regionCode: 'JP-13', role: 'PERSON' }, loginMethods: ['email'], faces: { organizations: [], individual: null }, supporterConsentUpToDate: true }
  session = { state: { status: 'ready', me }, mode: 'consult', refresh: async () => undefined, signOut: async () => { session.state = { status: 'anonymous' } } }
  window.location.search = ''
})

test('電話番号: 確認が済むと、同じ場所に「確認しました」が残り、読み上げは 1 回。開き直しても出ていて、そのときは読み上げない', async () => {
  const individual = { realName: '見本 花子', phoneVerified: false, status: 'ACTIVE', hasPhoto: false }
  ;(me.faces as Record<string, unknown>).individual = individual
  const DONE = '[support.join.phoneDone]'
  const verify = async () => {
    const m = await open('support/join/')
    assert.equal(count(m.text(), DONE), 0)
    await m.fill((h) => h.props.type === 'tel', { value: '090-1234-5678' })
    await m.press('[support.join.sendSms]')
    await m.fill((h) => h.props.autoComplete === 'one-time-code', { value: '123456' })
    await m.press('[support.join.verifyPhone]')
    return m
  }
  refuse = true
  const failed = await verify()
  assert.equal(count(failed.text(), DONE), 0)
  assert.ok(failed.text().includes('[support.join.saveFailed]'))
  refuse = false
  // 読み直した /api/me が「確認済み」になる(前は、ここで欄ごと消えていた)
  session.refresh = async () => { individual.phoneVerified = true }
  const m = await verify()
  assert.equal(count(m.text(), DONE), 1)
  assert.deepEqual(m.announced(), [DONE])
  assert.equal(m.all((h) => h.tag === 'input').length, 0)
  const again = await open('support/join/')
  assert.equal(count(again.text(), DONE), 1)
  assert.deepEqual(again.announced(), [])
})

const WITHDRAWN = '[app.entry.withdrawn]'
// トップを開いて、少し待つ
const top = async () => { const m = await open(''); await m.settle(150); return m }
const withdraw = async () => {
  get = () => ({ openCases: 0, consultations: 0, organizations: [], eraseAll: false })
  const m = await open('me/withdraw/')
  await m.fill((h) => h.props.type === 'checkbox', { checked: true })
  await m.press('[app.withdraw.submit]')
  return m
}

test('退会: 移った先のトップで 1 回だけ「退会しました」。開き直すと消え、直接開いた人には出ない', async () => {
  session.state = { status: 'anonymous' }
  assert.equal(count((await top()).text(), WITHDRAWN), 0)
  session.state = { status: 'ready', me }
  await withdraw()
  assert.deepEqual([calls.map((c) => c.path), moves], [['/api/me/withdraw'], ['/']])
  const first = await top()
  assert.equal(count(first.text(), WITHDRAWN), 1)
  assert.deepEqual(first.announced(), [WITHDRAWN])
  first.unmount()
  assert.equal(count((await top()).text(), WITHDRAWN), 0)
})

test('退会できなかったとき: 移らず、「退会しました」と出さない', async () => {
  refuse = true
  const m = await withdraw()
  assert.ok(m.text().includes('[app.withdraw.failed]'))
  assert.deepEqual(moves, [])
  assert.equal(count((await top()).text(), WITHDRAWN), 0)
})

test('LINE で確認して退会: 退会したときだけ、トップで知らせる(連携の解除・失敗・取りやめでは出さない)', async () => {
  const back = async (search: string, action: string) => { session.state = { status: 'ready', me }; moves = []; window.location.search = search; write = () => ({ action }); const m = await open('auth/line/'); m.unmount(); return moves }
  assert.deepEqual(await back('?code=c&state=s', 'unlink'), ['/me?line=unlinked'])
  assert.deepEqual(await back('?error=access_denied', 'withdraw'), ['/me?line=cancelled'])
  refuse = true
  assert.deepEqual(await back('?code=c&state=s', 'withdraw'), [])
  session.state = { status: 'anonymous' }
  assert.equal(count((await top()).text(), WITHDRAWN), 0)
  refuse = false
  assert.deepEqual(await back('?code=c&state=s', 'withdraw'), ['/'])
  const m = await top()
  assert.equal(count(m.text(), WITHDRAWN), 1)
  assert.deepEqual(m.announced(), [WITHDRAWN])
})

const offer = (id: string, o: object = {}) => ({ id, status: 'PENDING', kind: 'ORGANIZATION', name: `団体${id}`, withdrawn: false, photoUrl: null, facePhoto: false, approved: true, phoneVerified: false, remoteOk: false, message: '手伝えます', acceptedOrder: null, invitedByName: null, ...o })
const consult = (o: object) => ({ canDecide: true, viaProxy: false, case: { id: 'c1', title: '題', status: 'OPEN', subjectType: 'PERSON', subjectName: null, description: '本文', addenda: [], outcome: null, indicators: [], indicatorTexts: [], isMinor: false, urgent: false, supporterResolvedAt: null, acceptedCount: 0, stoppedSupporter: null, maxSupporters: 3, referrals: [], thanked: false, canThank: false, offers: [], ...o } })

test('相談を取り消す・終える: 済んだことが画面に残る。失敗したら出さない', async () => {
  for (const [offers, status, label, menu, submit] of [[[], 'OPEN', 'cancelled', 'cancel', 'submit'], [[offer('o1', { status: 'ACCEPTED', acceptedOrder: 1 })], 'MATCHED', 'ended', 'cancelMatched', 'submitMatched']] as const) {
    const DONE = `[consult.case.${label}]`
    get = () => consult({ status, offers })
    refuse = true
    const m = await open('cases/[id]/', 'c1')
    await click(m, (h) => h.props['aria-label'] === '[consult.case.more]')
    await m.press(`[consult.case.${menu}]`)
    await m.fill((h) => h.props.type === 'radio', { checked: true })
    await m.press(`[consult.cancel.${submit}]`)
    assert.equal(count(m.text(), DONE), 0)
    refuse = false
    write = () => { get = () => consult({ status: 'CANCELLED', offers }); return {} }
    await m.press(`[consult.cancel.${submit}]`)
    assert.equal(count(m.text(), DONE), 1)
    assert.deepEqual(m.announced(), [DONE])
    const again = await open('cases/[id]/', 'c1')
    assert.deepEqual([count(again.text(), DONE), again.announced()], [1, []])
  }
})

test('申し出を見送る: 一覧から消えた場所に、だれの申し出を見送ったかが出る', async () => {
  get = () => consult({ offers: [offer('o1')] })
  const m = await open('cases/[id]/', 'c1')
  // 「今回は見送る」は、申し出を開いた先にある
  await click(m, (h) => h.props['aria-expanded'] === false && String(h.props['aria-controls']).startsWith('id'))
  const DONE = '[consult.offers.passed 団体o1]'
  refuse = true
  await m.press('[consult.offers.pass]')
  assert.equal(count(m.text(), DONE), 0)
  refuse = false
  write = () => { get = () => consult({}); return {} }
  await m.press('[consult.offers.pass]')
  assert.equal(count(m.text(), DONE), 1)
  assert.deepEqual(m.announced(), [DONE])
})

test('支え手が、申し出を取り下げる・支援をやめる・招待を断る: 済んだことが出る', async () => {
  const detail = (myOffer: object | null, status: string) => ({ case: { id: 'c1', status, subjectType: 'COMPANY', subjectName: '見本の会社', areaGoals: [], indicators: [], waitingHours: 1, canOffer: true, description: '本文', addenda: [], outcome: null, supporterResolvedAt: null, title: '題' }, myOffer, isLead: true, leadSince: null, member: null, locked: false })
  const mine = (status: string) => ({ id: 'o1', status, message: '手伝えます', acceptedOrder: 1, invited: status === 'INVITED' })
  const reasoned = (m: Awaited<ReturnType<typeof open>>) => m.fill((h) => h.tag === 'textarea', { value: '都合' })
  for (const [status, button, key, left] of [['PENDING', 'withdraw', 'withdrawn', 'WITHDRAWN'], ['ACCEPTED', 'withdrawMatched', 'stopped', 'WITHDRAWN'], ['INVITED', 'declineInvitation', 'invitationDeclined', 'DECLINED']] as const) {
    get = () => detail(mine(status), status === 'ACCEPTED' ? 'MATCHED' : 'OPEN')
    const m = await open('support/cases/[id]/', 'c1')
    if (status === 'ACCEPTED') { await m.press(`[support.case.${button}]`); await reasoned(m) }
    const DONE = `[support.case.${key}]`
    refuse = true
    await m.press(`[support.case.${button}]`)
    assert.equal(count(m.text(), DONE), 0)
    refuse = false
    write = () => { get = () => detail(mine(left), 'OPEN'); return {} }
    await m.press(`[support.case.${button}]`)
    assert.equal(count(m.text(), DONE), 1, key)
    assert.deepEqual(m.announced(), [DONE])
    // もう一度申し出たら消える
    write = () => { get = () => detail(mine('PENDING'), 'OPEN'); return {} }
    await m.fill((h) => h.tag === 'textarea', { value: '手伝います' })
    await m.press('[support.case.offer]')
    assert.equal(count(m.text(), DONE), 0)
  }
})

test('支援団体への招待に参加する・断る: 招待の枠が消えても、済んだことが出る。失敗したら出さない', async () => {
  const { Invitations } = await import('../../src/components/support/Invitations')
  const { useState } = (await import('react')).default
  const Holder = () => { const [answered, setAnswered] = useState<string | null>(null); return createElement(Invitations, { answered, setAnswered }) }
  for (const [button, key] of [['accept', 'accepted'], ['decline', 'declined']] as const) {
    const invited = { invitations: [{ id: 'i1', role: 'MEMBER', organizationName: '見本の相談室', expiresAt: '' }] }
    get = () => invited
    const m = mount(createElement(Holder))
    await m.settle()
    const DONE = `[support.invitations.${key} 見本の相談室]`
    refuse = true
    await m.press(`[support.invitations.${button}]`)
    assert.equal(count(m.text(), DONE), 0)
    refuse = false
    write = () => { get = () => ({ invitations: [] }); return {} }
    await m.press(`[support.invitations.${button}]`)
    assert.equal(m.text(), DONE)
    assert.deepEqual(m.announced(), [DONE])
  }
})

test('支援団体のページで保存する: 紹介・活動地域・社会課題のどれも、同じ「保存しました」が、読み上げにも 1 回出る。失敗したら出さない', async () => {
  const areas = { country: 'JP', registered: true, nationwide: true, regionCodes: [] }
  get = () => ({ organization: { id: 'o1', display_id: 'O-1', name: '見本の相談室', org_type: 'NPO', vetting_status: 'APPROVED', bio: null, contact_email: null, population: null, supporter: true, listed: false, photoUrl: null, issue_areas: [], social_links: null }, areas, myRole: 'OWNER', members: [], invitations: [] })
  for (const edit of [null, 'areasEdit', 'issueAreasEdit']) {
    const m = await open('support/org/[id]/', 'o1')
    if (edit) await m.press(`[support.org.${edit}]`)
    // 保存するボタンは紹介の欄にもあるので、最後の物を押す
    const save = async () => { (m.all((h) => h.tag === 'button' && h.children.join('') === '[support.org.save]').at(-1)?.props.onClick as () => void)(); await m.settle() }
    refuse = true
    await save()
    assert.equal(count(m.text(), '[support.org.saved]'), 0, String(edit))
    assert.equal(m.all((h) => h.props.role === 'alert').length, 1, String(edit))
    refuse = false
    await save()
    assert.equal(count(m.text(), '[support.org.saved]'), 1, String(edit))
    assert.deepEqual(m.announced(), ['[support.org.saved]'], String(edit))
    assert.equal(m.all((h) => h.props.role === 'alert').length, 0, String(edit))
  }
})
