// 見本版(#219)の API。アプリの /api/* が返す形を、ブラウザの中の状態から作る。
// 状態はタブを閉じると消える(sessionStorage)。どこにも送らない
import { ADDENDUM_MAX_CHARS, ADDENDUM_MAX_COUNT } from '@/lib/domain/caseAddenda'
import { inScope, scopeCounts, type CoordinatorScope } from '@/lib/domain/coordinator'
import { blockColumns, blockPrefectures, columnTotals, heatmap, JP_BLOCKS, periodStart, prefectureColumns, STATS_PERIODS, summarize, toCsv, csvRows, type StatsPeriod } from '@/lib/domain/coordinatorStats'
import { shortTitle } from '@/lib/domain/intake'
import { orgKind } from '@/lib/domain/orgKind'
import { AREA_SUBJECTS, type AreaSubject } from '@/lib/domain/supportAreas'
import type { LastMessage } from '@/lib/domain/talk'
import type { MeOrganizationFace, MePerson, MeResponse } from '@/lib/client/meTypes'
import type { ConsulteeCaseView } from '@/lib/server/consulteeView'
import type { CoordinatorCaseDetail, NudgedCase, SuggestedOrg } from '@/lib/server/coordinator'
import type { CoordinatorSettings } from '@/lib/server/coordinatorSettings'
import type { SupportCaseItem } from '@/lib/server/supportCases'
import { handleAdmin, initialAdmin, type AdminState } from './admin'
import { hoursAgo, ME, MY_ORG_ID, myCase, myCases, offerOf, ORGS, photoUrl, poolCases, PREFECTURES, regionNameOf, statsCases, supportedCase, uuid, type PoolCase } from './data'

export const SCENES = ['entry', 'first', 'consult', 'support', 'coordinator', 'terms', 'supporterTerms', 'admin'] as const
export type Scene = (typeof SCENES)[number]

type Side = 'CONSULTEE' | 'SUPPORTER'
type Msg = { id: string; side: Side | 'SYSTEM'; key?: string; content: string; by: string; at: string }
type MyOffer = { status: SupportCaseItem['myOfferStatus']; message: string; at: string }
type Team = CoordinatorSettings['teams'][number]
type Contact = { department: string; name: string; email: string }

export type DemoState = {
  scene: Scene
  signedIn: boolean
  onboarded: boolean
  // 規約の新しい版と、やりとりの訳に同意したか
  consented: boolean
  // 支え手向け利用規約に同意しているか
  supporterConsented: boolean
  translate: boolean
  // 訳を頼んだ相談
  translated: string[]
  person: MePerson
  organizations: MeOrganizationFace[]
  individual: { realName: string; phoneVerified: boolean; status: 'ACTIVE' | 'SUSPENDED' } | null
  mailOn: boolean
  mine: ConsulteeCaseView[]
  pool: PoolCase[]
  offers: Record<string, MyOffer>
  threads: Record<string, Msg[]>
  nudged: Record<string, { organizationId: string; at: string }[]>
  recruited: Record<string, string>
  teams: Team[]
  morningMail: boolean
  contact: Contact
  org: { bio: string; email: string; issueAreas: string[]; nationwide: boolean; regionCodes: string[]; invites: { id: string; email: string; role: string }[] }
  // 運営の画面の見本(運営の場面だけが持つ)
  admin: AdminState | null
  seq: number
}

const face = (name: string, x: Partial<MeOrganizationFace>): MeOrganizationFace =>
  ({ organizationId: MY_ORG_ID, organizationName: name, orgType: 'NPO', vettingStatus: 'APPROVED', role: 'OWNER', canSupport: true, isCoordinator: false, contractEnded: false, contractRequested: false, contractStartsOn: null, supporter: true, canApplySupporter: false, ...x })

const msg = (n: number, side: Msg['side'], by: string, content: string, hours: number, key?: string): Msg => ({ id: `m${n}`, side, by, content, at: hoursAgo(hours), key })

export function initialState(scene: Scene): DemoState {
  const supporting = scene === 'support' || scene === 'supporterTerms' || scene === 'coordinator'
  return {
    scene,
    signedIn: scene !== 'entry',
    onboarded: scene !== 'entry',
    consented: scene !== 'terms',
    supporterConsented: scene !== 'supporterTerms',
    translate: false,
    translated: [],
    person: { id: ME, displayId: 'S-1', role: scene === 'admin' ? 'ADMIN' : 'PERSON', displayName: scene === 'admin' ? '運営' : '花子', age: 35, isMinor: false, country: 'JP', regionCode: 'JP-40', municipalityCode: null, municipalityName: null, locale: 'ja' },
    organizations: scene === 'support' || scene === 'supporterTerms' ? [face('見本若者支援センター', {}), face('見本商店街の会', { organizationId: uuid(901), orgType: 'COMMUNITY', vettingStatus: 'NOT_APPLIED', supporter: false, canSupport: false, canApplySupporter: true })] : scene === 'coordinator' ? [face('見本地域つながりセンター', { orgType: 'INTERMEDIARY', isCoordinator: true })] : [],
    individual: null,
    mailOn: true,
    mine: scene === 'consult' || scene === 'terms' || supporting ? myCases() : [],
    pool: supporting ? [...poolCases(), supportedCase()] : [],
    offers: supporting ? { [uuid(7)]: { status: 'ACCEPTED', message: '働き方を見直す相談を受けています。', at: hoursAgo(150) } } : {},
    threads: {
      [uuid(22)]: [
        msg(1, 'SUPPORTER', '見本ケアの会', 'はじめまして。お父さまの介護は、いつごろ始まりましたか。', 60),
        msg(2, 'CONSULTEE', '花子', '10 月の終わりです。週に 2 回、早退しています。', 52),
        msg(3, 'SUPPORTER', '見本ケアの会', '使える制度の一覧をまとめました。見てもらえますか。', 3),
      ],
      [uuid(24)]: [msg(8, 'CONSULTEE', '花子', '来週も行ってみたいと言っています。', 40), msg(9, 'SUPPORTER', '見本まなびの広場', 'うれしいです。いつでも来てください。', 27), msg(10, 'SYSTEM', '', '', 26, 'resolveReported')],
      [uuid(25)]: [
        msg(21, 'SUPPORTER', '見本多言語サポートセンター', 'Hello. You can write to us in Japanese. Which office did you visit?', 30),
        msg(22, 'CONSULTEE', '花子', '市役所の窓口に行きました。書類の英語の説明がありませんでした。', 28),
        msg(23, 'SUPPORTER', '見本多言語サポートセンター', 'Thank you. We can read the form together online this week.', 27.5),
      ],
      [uuid(23)]: [msg(4, 'SUPPORTER', '見本くらしの相談室', '奨学金の申し込み、おつかれさまでした。', 1210), msg(5, 'SYSTEM', '', '', 1200, 'resolvedConfirmed')],
      [uuid(7)]: [
        msg(6, 'SUPPORTER', '見本若者支援センター', 'お話を聞かせてください。来週、30 分ほど時間はありますか。', 20),
        msg(7, 'CONSULTEE', 'みどり', '来週の火曜の夕方なら話せそうです。', 2),
      ],
    },
    nudged: { [uuid(1)]: [{ organizationId: ORGS[2].id, at: hoursAgo(20) }] },
    recruited: {},
    teams: [
      { id: 't0', name: null, nationwide: true, regionCodes: [], issueAreas: [], membershipIds: [] },
      { id: 't1', name: '若者支援チーム', nationwide: false, regionCodes: ['JP-40', 'JP-43'], issueAreas: ['PERSON:4', 'PERSON:8'], membershipIds: ['member-1', 'member-2'] },
    ],
    morningMail: true,
    contact: { department: '若者支援係', name: '見本 花子', email: 'sample@example.com' },
    org: { bio: '働くこと・学ぶことに迷う若い人の相談を受けています。', email: 'sample@example.com', issueAreas: ['PERSON:4', 'PERSON:8', 'COMMUNITY:4'], nationwide: false, regionCodes: ['JP-40', 'JP-43'], invites: [] },
    admin: scene === 'admin' ? initialAdmin() : null,
    seq: 100,
  }
}

// 違う言語で書かれた見本の文と、その訳
const TRANSLATIONS: Record<string, string> = {
  m21: 'こんにちは。日本語で書いてもらってかまいません。どの窓口に行きましたか。',
  m23: 'ありがとうございます。今週、オンラインで一緒に書類を読めます。',
}

export type DemoResponse = { status: number; body: unknown; csv?: string }
const ok = (body: unknown = { ok: true }): DemoResponse => ({ status: 200, body })
const missing: DemoResponse = { status: 404, body: { error: '見つかりません', code: 'NOT_FOUND' } }

const secondsSince = (iso: string) => (Date.now() - Date.parse(iso)) / 1000
const now = () => new Date().toISOString()

function me(s: DemoState): MeResponse {
  if (!s.onboarded) return { onboarded: false, email: 'sample@example.com' }
  return { onboarded: true, email: 'sample@example.com', person: s.person, consentsUpToDate: s.consented, supporterConsentUpToDate: s.supporterConsented, translateConsent: s.translate, faces: { organizations: s.organizations, individual: s.individual }, mfa: { enrolled: true, verified: true }, loginMethods: ['email'] }
}

const lastOf = (list: Msg[] | undefined): LastMessage | null => {
  const m = [...(list ?? [])].reverse().find((x) => x.side !== 'SYSTEM')
  return m && m.side !== 'SYSTEM' ? { at: m.at, preview: m.content, side: m.side, senderName: m.by, individual: false } : null
}
const say = (s: DemoState, caseId: string, side: Msg['side'], by: string, content: string, key?: string) => {
  s.threads[caseId] = [...(s.threads[caseId] ?? []), { id: `m${++s.seq}`, side, by, content, at: now(), key }]
}

// 送ったものに、少しあとで見本の返事が返る。画面を読み直すたびに、時間がたっていれば進める
function advance(s: DemoState) {
  for (const c of s.mine) {
    if (c.status === 'OPEN' && c.offers.length === 0 && secondsSince(c.createdAt) > 20) {
      c.offers = [offerOf(ORGS[0], '読ませていただきました。力になれそうです。よければ、もう少し詳しく聞かせてください。', { remoteOk: true, createdAt: now() })]
    }
  }
  for (const [id, o] of Object.entries(s.offers)) {
    const p = s.pool.find((x) => x.item.id === id)
    if (o.status !== 'PENDING' || !p || secondsSince(o.at) < 20) continue
    o.status = 'ACCEPTED'
    p.item.status = 'MATCHED'
    say(s, id, 'CONSULTEE', 'あおい', '申し出てくれて、ありがとうございます。話を聞いてほしいです。')
  }
  for (const [id, list] of Object.entries(s.threads)) {
    const last = list[list.length - 1]
    const mySide: Side = s.mine.some((c) => c.id === id) ? 'CONSULTEE' : 'SUPPORTER'
    if (!last || last.side !== mySide || !last.id.startsWith('m1') || secondsSince(last.at) < 10 || list.some((m) => m.key === 'replied')) continue
    const other = [...list].reverse().find((m) => m.side !== mySide && m.side !== 'SYSTEM')
    say(s, id, mySide === 'CONSULTEE' ? 'SUPPORTER' : 'CONSULTEE', other?.by ?? '見本くらしの相談室', 'ありがとうございます。確かめて、またここに書きます。', 'replied')
  }
}

const supportItem = (s: DemoState, p: PoolCase): SupportCaseItem => {
  const o = s.offers[p.item.id]
  const waitingHours = Math.floor((Date.now() - Date.parse(p.item.createdAt)) / 3_600_000)
  const live = o && o.status !== 'WITHDRAWN' && o.status !== 'DECLINED'
  return { ...p.item, waitingHours, myOfferStatus: o?.status ?? null, offersCount: p.item.offersCount + (live && p.item.id !== uuid(7) ? 1 : 0), canOffer: !live && p.item.status === 'OPEN', lastMessage: lastOf(s.threads[p.item.id]) }
}

const involvedStatuses = ['PENDING', 'INVITED', 'ACCEPTED']
const matchRank = (c: SupportCaseItem) => (c.match?.area ? 2 : 0) + (c.match?.region ? 1 : 0)
const ranked = (list: SupportCaseItem[]) => [...list].sort((a, b) => matchRank(b) - matchRank(a) || b.waitingHours - a.waitingHours)

function suggestions(caseId: string): SuggestedOrg[] {
  return [
    { entryId: 'e1', name: ORGS[2].name, kind: 'registered', organizationId: ORGS[2].id, phone: null, website: null, recruitedAt: null },
    { entryId: 'e2', name: '見本学びの相談所', kind: 'unregistered', organizationId: null, phone: null, website: 'https://example.com', recruitedAt: null },
    { entryId: 'e3', name: '見本若者サポート窓口', kind: 'window', organizationId: null, phone: '000-000-0000', website: 'https://example.com', recruitedAt: null },
  ].map((x) => ({ ...x, entryId: `${caseId}:${x.entryId}` })) as SuggestedOrg[]
}

function settings(s: DemoState): CoordinatorSettings {
  const day = (days: number) => hoursAgo(-days * 24).slice(0, 10)
  return {
    organizationId: MY_ORG_ID, organizationName: s.organizations[0]?.organizationName ?? '見本地域つながりセンター', orgType: 'INTERMEDIARY', role: 'OWNER', municipalityName: null, teams: s.teams,
    members: [{ id: 'member-1', role: 'OWNER', displayName: s.person.displayName, isMe: true }, { id: 'member-2', role: 'MEMBER', displayName: '太郎', isMe: false }, { id: 'member-3', role: 'MEMBER', displayName: 'さくら', isMe: false }],
    mailEnabled: s.morningMail, contract: { id: 'c1', plan: 'TRIAL', status: 'ACTIVE', startsOn: day(-30), endsOn: day(150), contact: s.contact, invoices: [] }, upcoming: [], requested: null, invoices: [], annual: null,
  }
}

function stats(q: URLSearchParams): DemoResponse {
  const period: StatsPeriod = STATS_PERIODS.find((p) => p === q.get('period')) ?? 'year'
  const cases = statsCases({ month: 0.12, quarter: 0.35, year: 1 }[period])
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10)
  const own = q.get('range') === 'mine' ? ['JP-40', 'JP-43'] : null
  const block = own ? null : q.get('block')
  const list = own ?? blockPrefectures(block)
  const columns = list ? prefectureColumns(list) : blockColumns()
  const inside = cases.filter((c) => !list || (c.regionCode !== null && list.includes(c.regionCode)))
  const subject: AreaSubject = AREA_SUBJECTS.find((x) => x === q.get('subject')) ?? 'PERSON'
  if (q.get('format') === 'csv') {
    const rows = csvRows(cases, AREA_SUBJECTS, columns).map((r) => [regionNameOf(r.column)?.local ?? r.column, r.subject, r.goal, r.cases ?? '5 件未満'])
    return { status: 200, body: null, csv: toCsv(['地域', '相談した人', '社会課題', '件数'], rows) }
  }
  const labels = list
    ? list.map((key) => ({ key, kind: 'prefecture', name: regionNameOf(key), own: ['JP-40', 'JP-43'].includes(key) }))
    : JP_BLOCKS.map((b) => ({ key: b.key, kind: 'block', name: null, own: b.key === 'kyushu' }))
  return ok({ period: { from: periodStart(period, today).day, to: today }, canNarrow: true, block: list && !own ? block : null, subject, columns: labels, summary: summarize(inside), totals: columnTotals(cases, subject, columns), rows: heatmap(cases, subject, columns) })
}

type Body = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v : '')

export function handleApi(s: DemoState, method: string, url: URL, body: Body): DemoResponse {
  advance(s)
  const p = decodeURIComponent(url.pathname)
  const q = url.searchParams
  const at = (re: RegExp) => re.exec(p)
  let m: RegExpExecArray | null

  // ---- 公開・共通 ----
  if (p === '/api/regions') return ok({ regions: q.get('country') === 'JP' ? PREFECTURES : [] })
  if (p === '/api/municipalities') return ok({ municipalities: ['見本市', '見本東市', '見本町'].map((name, i) => ({ code: `99900${i}`, name, kind: 'CITY' })) })
  if (p === '/api/public/geo') return ok({ country: 'JP' })
  if (p === '/api/public/trial/classify') return ok({ title: null, ids: [], source: 'none' })
  if (p === '/api/public/supporters') return ok({ supporters: ORGS.map((o) => ({ id: o.id, organization_name: o.name })) })
  // お知らせの「見え方を確認」で出す団体の札
  if ((m = at(/^\/api\/public\/supporters\/([^/]+)$/))) {
    const o = ORGS.find((x) => x.id === m?.[1])
    if (!o) return missing
    return ok({
      supporter: {
        id: o.id, display_name: o.name, organization_name: o.name, photo_url: o.photo ? photoUrl(o.id) : null, supporter_type: orgKind(o.orgType), bio: o.bio, social_links: [], created_at: hoursAgo(o.joined * 24), resolved_count: o.resolved,
        service_area_nationwide: o.nationwide, service_areas: o.regions.map((code) => ({ region_code: code, name_local: regionNameOf(code)?.local ?? code, name_en: regionNameOf(code)?.en ?? code })),
      },
      badges: o.thanks > 0 ? { grateful_partner: o.thanks } : {},
    })
  }
  if (p.startsWith('/api/public/invites/')) return ok({ organizationName: '見本地域つながりセンター' })
  if (p === '/api/contact') return ok({ display_id: 'Q-1' })

  // ---- 運営 ----
  if (p.startsWith('/api/admin/')) return s.admin ? handleAdmin(s.admin, method, p.slice('/api/admin'.length), q, body) : { status: 403, body: { error: 'Forbidden' } }

  // ---- わたし ----
  if (p === '/api/me' && method === 'GET') return s.signedIn ? ok(me(s)) : { status: 401, body: { error: 'ログインが必要です' } }
  if (p === '/api/me') {
    const code = 'regionCode' in body ? (body.regionCode as string | null) : s.person.regionCode
    const age = typeof body.age === 'number' ? body.age : s.person.age
    s.person = { ...s.person, displayName: text(body.displayName) || s.person.displayName, age, isMinor: age !== null && age < 18, country: text(body.country) || s.person.country, regionCode: code, locale: text(body.locale) || s.person.locale }
    s.onboarded = true
    s.translate = body.translate === true
    return ok()
  }
  if (p === '/api/me/notifications') {
    if (method === 'PATCH' && typeof body.email === 'boolean') s.mailOn = body.email
    return ok({ email: s.mailOn, push: false })
  }
  if (p === '/api/me/invitations') return ok({ invitations: [] })
  if (p === '/api/me/consents') { s.consented = true; s.translate = body.translate === true; return ok() }
  if (p === '/api/me/supporter-consent') { s.supporterConsented = true; return ok() }
  if (p === '/api/me/translate-consent') { s.translate = body.agree === true; return ok() }
  if (p === '/api/me/withdraw' && method === 'GET') {
    return ok({
      openCases: s.mine.filter((c) => c.status === 'OPEN' || c.status === 'MATCHED').length,
      organizations: s.organizations.filter((o) => o.role === 'OWNER').map((o) => ({
        id: o.organizationId, name: o.organizationName, supporter: o.supporter,
        members: o.organizationId === MY_ORG_ID ? [{ membershipId: 'member-2', name: '太郎' }, { membershipId: 'member-3', name: 'さくら' }] : [],
      })),
    })
  }
  if (p === '/api/me/withdraw' || p === '/api/me/discard-new') { Object.assign(s, initialState('entry')); return ok() }
  if (p === '/api/handover') return ok({ caseId: s.mine[0]?.id ?? uuid(21) })

  // ---- 相談する人 ----
  if (p === '/api/cases' && method === 'GET') {
    return ok({
      cases: s.mine.map((c) => ({
        id: c.id, title: c.title, firstIndicator: null, ownWords: shortTitle(c.description), status: c.status, subjectType: c.subjectType, subjectName: c.subjectName,
        pendingOffers: c.status === 'OPEN' ? c.offers.filter((o) => o.status === 'PENDING').length : 0, isProxy: false, lastMessage: lastOf(s.threads[c.id]), resolveAsked: c.status === 'MATCHED' && c.supporterResolvedAt !== null, createdAt: c.createdAt,
      })),
    })
  }
  if (p === '/api/cases') {
    const description = text(body.description)
    const subjectType = body.subjectType === 'COMPANY' || body.subjectType === 'COMMUNITY' ? body.subjectType : 'PERSON'
    const owner = s.organizations.find((o) => o.organizationId === body.subjectOrganizationId)
    const c = myCase(++s.seq, shortTitle(description), description, { since: text(body.since) || null, wish: text(body.wish) || null, createdAt: now(), subjectType, subjectName: owner?.organizationName ?? null })
    s.mine = [c, ...s.mine]
    return ok({ id: c.id })
  }
  if ((m = at(/^\/api\/cases\/([^/]+)(\/.*)?$/))) {
    const [, id, rest = ''] = m
    const c = s.mine.find((x) => x.id === id)
    if (rest === '/messages') {
      const viewer: Side = c ? 'CONSULTEE' : 'SUPPORTER'
      const org = s.organizations.find((o) => o.supporter)?.organizationName ?? '見本若者支援センター'
      if (method === 'POST') { say(s, id, viewer, viewer === 'CONSULTEE' ? s.person.displayName : org, text(body.content)); return ok() }
      const after = q.get('after')
      const open = c ? c.status === 'MATCHED' : s.pool.some((x) => x.item.id === id && x.item.status === 'MATCHED')
      return ok({
        open,
        messages: (s.threads[id] ?? []).filter((x) => !after || x.at > after).map((x) => ({
          id: x.id, kind: x.side === 'SYSTEM' ? 'SYSTEM' : 'USER', content: x.content, system: x.side === 'SYSTEM' ? { key: x.key, params: {} } : null, mine: x.side === viewer,
          side: x.side === 'SYSTEM' ? 'CONSULTEE' : x.side, senderLabel: x.by, originalLanguage: TRANSLATIONS[x.id] ? 'en' : 'ja', translation: s.translated.includes(id) ? TRANSLATIONS[x.id] ?? null : null, createdAt: x.at,
        })),
      })
    }
    if (rest === '/messages/translate') { s.translated = [...s.translated, id]; return ok() }
    if (!c) return missing
    if (rest === '' && method === 'GET') return ok({ case: c, canDecide: true })
    if (rest === '/referrals' && method === 'GET') {
      if (secondsSince(c.createdAt) < 6) return ok({ pending: true, suggestions: [], general: null, addendum: null })
      const base = { phone: '000-000-0000', website: 'https://example.com', hours: null, unregistered: true, canShare: true, area: null, attribution: null, sourceUrl: 'https://example.com' }
      return ok({
        pending: false, general: null, addendum: { allowed: c.addenda.length < ADDENDUM_MAX_COUNT, maxChars: ADDENDUM_MAX_CHARS },
        suggestions: [
          { ...base, id: 'r1', kind: 'ORGANIZATION', name: '見本くらし応援ネット', reason: '生活費や支払いの相談を受けていて、窓口への付き添いもしています。', channels: ['PHONE', 'VISIT'] },
          { ...base, id: 'r2', kind: 'ORGANIZATION', name: '見本よりそい電話相談', reason: '何から話せばよいか分からないときも、順番に聞いてくれます。', channels: ['PHONE'], hours: '平日 10:00〜18:00', area: { kind: 'NATIONWIDE' } },
          { ...base, id: 'r3', kind: 'PUBLIC', name: '見本市 くらしの相談窓口', reason: '使える制度を調べて、申し込みを手伝います。', channels: ['PHONE', 'VISIT'], hours: '平日 8:30〜17:15', canShare: false },
        ],
      })
    }
    if (rest === '/referrals') { c.consentedReferralIds = [...c.consentedReferralIds, text(body.entryId)]; return ok() }
    if (rest === '/addenda') { c.addenda = [...c.addenda, { id: `a${++s.seq}`, body: text(body.body), createdAt: now() }]; return ok() }
    const offerId = /^\/offers\/(.+)$/.exec(rest)?.[1]
    const offer = c.offers.find((o) => o.id === offerId)
    if (offer) {
      if (body.action === 'accept') {
        c.acceptedCount += 1
        Object.assign(offer, { status: 'ACCEPTED', acceptedOrder: c.acceptedCount })
        c.status = 'MATCHED'
        say(s, id, 'SUPPORTER', offer.name, '選んでくださって、ありがとうございます。まずは、いま一番困っていることから聞かせてください。')
      } else offer.status = 'DECLINED'
      return ok()
    }
    if (rest === '/actions') {
      if (body.action === 'cancel') c.status = 'CANCELLED'
      if (body.action === 'confirmResolved') { Object.assign(c, { status: 'RESOLVED', resolvedAt: now(), thanked: Array.isArray(body.thanks) && body.thanks.length > 0 }); say(s, id, 'SYSTEM', '', '', 'resolvedConfirmed') }
      if (body.action === 'notYet') { c.supporterResolvedAt = null; say(s, id, 'SYSTEM', '', '', 'resolvedNotYet') }
      if (body.action === 'thanks') c.thanked = true
      return ok()
    }
    return ok()
  }

  // ---- 支える側になる・団体の登録 ----
  if (p === '/api/orgs') {
    const consult = body.purpose === 'CONSULT'
    const id = consult ? `66666666-6666-4666-8666-${String(++s.seq).padStart(12, '0')}` : MY_ORG_ID
    s.organizations = [...s.organizations, face(text(body.name) || '見本の団体', { organizationId: id, orgType: text(body.orgType) || 'NPO', vettingStatus: consult ? 'NOT_APPLIED' : 'PENDING', canSupport: false, supporter: !consult, canApplySupporter: consult })]
    return ok({ id })
  }
  if (/^\/api\/orgs\/[^/]+\/supporter-application$/.test(p)) return ok()
  if (p === '/api/support/profile') { s.individual = { realName: text(body.realName), phoneVerified: false, status: 'ACTIVE' }; return ok() }
  if (p === '/api/support/profile/phone') { if (s.individual) s.individual.phoneVerified = true; return ok() }
  if (p === '/api/support/directory-candidates') return ok({ candidates: [] })
  if (p === '/api/coordinator/application') {
    return ok(method === 'GET' ? { plans: { TRIAL: { feeYen: 0, months: 6 }, ANNUAL: { feeYen: null, months: 12 } }, organizations: [] } : undefined)
  }

  // ---- 支える側 ----
  const visible = s.pool.map((x) => supportItem(s, x))
  if (p === '/api/support/involved') return ok({ cases: visible.filter((c) => involvedStatuses.includes(c.myOfferStatus ?? '')) })
  if (p === '/api/support/nudges') {
    const c = visible.find((x) => x.id === uuid(10))
    return ok({ nudges: (s.scene === 'support' || s.scene === 'supporterTerms') && c && c.status === 'OPEN' && !c.myOfferStatus ? [{ item: c, at: hoursAgo(6), from: '見本市 暮らし支援係', message: '働きながらの介護に詳しい貴団体に、見ていただけると助かります。' }] : [] })
  }
  if (p === '/api/support/cases') {
    const kind = q.get('involvement')
    const offered = (c: SupportCaseItem) => involvedStatuses.includes(c.myOfferStatus ?? '')
    const subject = q.get('subject')
    const goal = Number(q.get('category') ?? 0)
    const list = visible
      .filter((c) => (kind === 'mine' ? offered(c) : kind === 'all' ? true : !offered(c) && c.status === 'OPEN'))
      .filter((c) => !subject || c.subjectType === subject)
      .filter((c) => !goal || c.areaGoals.includes(goal))
      .filter((c) => q.get('local') !== '1' || c.match?.region)
    return ok({ cases: ranked(list), lockedCount: 0, hasMore: false, nextOffset: 0 })
  }
  if (p === '/api/support/contributions') {
    const org = s.organizations[0]?.organizationName ?? null
    return ok({
      summary: { resolvedCases: 14, thanks: 6, byIndicator: { '8.5.2': 6, '4.4.1': 5, '1.3.1': 2, '3.8.2': 1 }, growth: { month: 2, year: 11 } },
      records: [{ kind: 'THANKS', at: hoursAgo(90), organization: org, indicators: [] }, { kind: 'RESOLVED', at: hoursAgo(120), organization: org, indicators: ['8.5.2', '4.4.1'] }, { kind: 'RESOLVED', at: hoursAgo(1200), organization: org, indicators: ['1.3.1'] }],
    })
  }
  if ((m = at(/^\/api\/support\/indicators\/(.+)$/))) return ok({ code: m[1], resolved: { count: 128, growth: { month: 9, year: 120 } }, mine: 6, facing: { value: 210_000_000, year: 2024, series: 'SAMPLE', source: '見本の数字', method: 'share' }, possible: { value: 8_100_000_000, year: 2024, source: '見本の数字' } })
  if (p === '/api/support/proxy') return ok({ id: uuid(1), code: 'K7QXW-2MRDP', expiresAt: hoursAgo(-24 * 30) })
  if ((m = at(/^\/api\/support\/cases\/([^/]+)(\/.*)?$/))) {
    const [, id, rest = ''] = m
    const c = s.pool.find((x) => x.item.id === id)
    if (!c) return missing
    const mine = s.offers[id]
    if (rest === '') {
      const live = mine && involvedStatuses.includes(mine.status ?? '')
      const member = { userId: ME, displayName: s.person.displayName, isMe: true, active: true, canChange: true, candidates: [{ userId: 'u2', displayName: '太郎', isMe: false }] }
      return ok({
        case: { ...supportItem(s, c), description: c.description, addenda: c.addenda, since: c.since, wish: c.wish, supporterResolvedAt: s.threads[id]?.some((x) => x.key === 'resolveReported') ? now() : null },
        myOffer: mine ? { id: `o-${id}`, status: mine.status, message: mine.message, acceptedOrder: mine.status === 'ACCEPTED' ? 1 : null, invited: false } : null,
        isLead: mine?.status === 'ACCEPTED', member: live ? member : null, locked: false,
      })
    }
    if (rest === '/offer' && method === 'POST') { s.offers[id] = { status: 'PENDING', message: text(body.message), at: now() }; return ok() }
    if (rest === '/offer') { if (mine) mine.status = 'WITHDRAWN'; c.item.status = 'OPEN'; return ok() }
    if (rest === '/report') { say(s, id, 'SYSTEM', '', '', 'resolveReported'); return ok() }
    return ok()
  }
  if (/^\/api\/support\/orgs\/[^/]+$/.test(p) && method === 'GET') {
    const o = s.organizations.find((x) => p.endsWith(x.organizationId)) ?? s.organizations[0]
    if (!o) return missing
    return ok({
      organization: { id: o.organizationId, display_id: 'ORG-1', name: o.organizationName, org_type: o.orgType, vetting_status: o.vettingStatus, bio: s.org.bio, contact_email: s.org.email, population: null, supporter: o.supporter, photoUrl: photoUrl(MY_ORG_ID), issue_areas: s.org.issueAreas },
      areas: { country: 'JP', registered: true, nationwide: s.org.nationwide, regionCodes: s.org.regionCodes }, myRole: 'OWNER',
      members: settings(s).members.map((x) => ({ ...x, status: 'ACTIVE' })), invitations: s.org.invites,
    })
  }
  if (/^\/api\/support\/orgs\/[^/]+$/.test(p)) {
    if (typeof body.bio === 'string') s.org.bio = body.bio
    if (typeof body.contactEmail === 'string') s.org.email = body.contactEmail
    if (Array.isArray(body.issueAreas)) s.org.issueAreas = body.issueAreas as string[]
    return ok()
  }
  if (/^\/api\/support\/orgs\/[^/]+\/areas$/.test(p)) { s.org.nationwide = body.nationwide === true; s.org.regionCodes = (body.regionCodes as string[] | undefined) ?? []; return ok() }
  if (/^\/api\/support\/orgs\/[^/]+\/invitations$/.test(p)) { s.org.invites = [...s.org.invites, { id: `i${++s.seq}`, email: text(body.email), role: text(body.role) || 'MEMBER' }]; return ok() }

  // ---- コーディネーター ----
  const unmatched = visible.filter((c) => c.status === 'OPEN' && c.offersCount === 0)
  if (p === '/api/support/coordinator') {
    const team = s.teams.find((t) => t.id === q.get('team')) ?? s.teams[1] ?? s.teams[0]
    const assignment = { ...team, municipalityCode: null }
    const all = unmatched.map((c) => ({ c, match: { area: c.areaGoals.some((g) => team.issueAreas.includes(`${c.subjectType}:${g}`)), region: !team.nationwide && c.regionCode !== null && team.regionCodes.includes(c.regionCode) } }))
    const scope = (q.get('scope') ?? 'mine') as CoordinatorScope
    const offset = Number(q.get('offset') ?? 0)
    const list = ranked(all.filter((x) => inScope(x.match, assignment, scope)).map(({ c, match }) => ({ ...c, match })))
    const nudgedCases: NudgedCase[] = Object.entries(s.nudged).flatMap(([id, list]) => {
      const c = visible.find((x) => x.id === id)
      return c && list[0] ? [{ id, displayId: `C-${Number(id.slice(-4))}`, title: c.title, locked: false, state: 'waiting' as const, byNudged: false, nudgedAt: list[0].at }] : []
    })
    return ok({
      teamId: team.id, teams: s.teams.map(({ id, name }) => ({ id, name })), hasRegion: !team.nationwide, hasArea: team.issueAreas.length > 0, counts: scopeCounts(all.map((x) => x.match), assignment),
      cases: list.slice(offset, offset + 10).map((c) => ({ ...c, nudges: s.nudged[c.id]?.length ?? 0 })), hasMore: list.length > offset + 10, nextOffset: offset + 10, nudged: nudgedCases,
    })
  }
  if (p === '/api/support/coordinator/stats') return stats(q)
  if (p === '/api/support/coordinator/invites') return ok(method === 'POST' ? { token: 'mihon', expiresAt: hoursAgo(-24 * 30) } : { organizations: [{ name: '見本こども食堂の会', at: hoursAgo(70), state: 'PENDING' }] })
  if (p === '/api/support/coordinator/settings') {
    if (method === 'PATCH') { s.morningMail = body.mailEnabled === true; return ok() }
    return ok(settings(s))
  }
  if (p === '/api/support/coordinator/contract') { if (method === 'PATCH') s.contact = body.contact as Contact; return ok() }
  if ((m = at(/^\/api\/support\/coordinator\/teams(?:\/([^/]+))?$/))) {
    const id = m[1]
    if (method === 'DELETE') { s.teams = s.teams.filter((t) => t.id !== id); return ok() }
    const a = body.assignment as { nationwide: boolean; regionCodes: string[]; issueAreas: string[] }
    const team: Team = { id: id ?? `t${++s.seq}`, name: (body.name as string | null) ?? null, nationwide: a.nationwide, regionCodes: a.regionCodes, issueAreas: a.issueAreas, membershipIds: (body.membershipIds as string[] | undefined) ?? [] }
    s.teams = id ? s.teams.map((t) => (t.id === id ? team : t)) : [...s.teams, team]
    return ok()
  }
  if ((m = at(/^\/api\/support\/coordinator\/cases\/([^/]+)(\/.*)?$/))) {
    const [, id, rest = ''] = m
    const c = visible.find((x) => x.id === id)
    if (!c) return missing
    if (rest === '/nudge') { s.nudged[id] = [...(s.nudged[id] ?? []), { organizationId: text(body.organizationId), at: now() }]; return ok() }
    if (rest === '/recruit') { s.recruited[text(body.entryId)] = now(); return ok() }
    const orgs = ORGS.map((o) => ({ organizationId: o.id, name: o.name, issueAreas: o.issueAreas, match: { area: c.areaGoals.some((g) => o.issueAreas.includes(`${c.subjectType}:${g}`)), region: o.nationwide || (c.regionCode !== null && o.regions.includes(c.regionCode)) } }))
      .sort((a, b) => (Number(b.match.area) * 2 + Number(b.match.region)) - (Number(a.match.area) * 2 + Number(a.match.region)))
    const detail: CoordinatorCaseDetail = { suggested: suggestions(id).map((x) => ({ ...x, recruitedAt: s.recruited[x.entryId] ?? null })), orgs, nudged: s.nudged[id] ?? [] }
    return ok(detail)
  }

  return method === 'GET' ? missing : ok()
}
