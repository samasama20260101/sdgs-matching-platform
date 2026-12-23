// 見本版(#219)の運営の画面の API(/api/admin/*)。返す形は src/app/api/admin/**/route.ts と同じ。
// 判定は本物と同じ純粋関数(src/lib/domain)を使い、操作は見本の状態に反映する。人・団体・金額はすべて架空
import { hasUnresolvedPlaceholder } from '@/lib/news/bodyBlocks'
import type { LinkPreview } from '@/lib/news/linkPreview'
import { isNewsCategory, isNewsStatus, NEWS_CATEGORY_META, NEWS_SOURCE_URLS_MAX, type NewsPost, type NewsPostAdmin } from '@/lib/constants/news'
import { adminEmailChangeBlocker, normalizeEmail } from '@/lib/domain/accountEmail'
import { todayInTokyo } from '@/lib/domain/age'
import { CONTRACT_PLANS, contractEndsOn, coordinatorKind, isContractActive, isContractOver, type ContractPlan, type ContractStatus, type CoordinatorOrgType } from '@/lib/domain/coordinator'
import { claimState, directoryEntryIdOf, withDirectoryEntry, type ClaimState } from '@/lib/domain/directoryClaim'
import { optionsFor } from '@/lib/domain/intake'
import { isVettedPurpose, isVettingStatus, VETTING_STATUSES, vettingTargets, type VettingStatus } from '@/lib/domain/orgVetting'
import { isSupporterPurpose } from '@/lib/domain/publicSupporter'
import { setSensitivityByAdmin, type SensitiveReason } from '@/lib/domain/sensitivity'
import type { AreaSubject } from '@/lib/domain/supportAreas'
import type { ContractView } from '@/lib/server/coordinatorSettings'
import { areaLabels } from '@/lib/server/opsNotifyFormat'
import { hoursAgo, newsPosts, ORGS, photoUrl, regionNameOf, uuid } from './data'
import type { DemoResponse } from './state'

type Member = { userId: string; displayName: string; displayId: string; role: 'OWNER' | 'MEMBER'; suspended: boolean; email: string }
type AdminOrg = {
  id: string; displayId: string; name: string; orgType: string; status: VettingStatus; appliedAt: string; approvedAt: string | null; note: string
  application: Record<string, string>; contactEmail: string | null; prefecture: string | null; population: number | null; photo: boolean
  issueAreas: string[]; areas: { nationwide: boolean; regionCodes: string[] } | null; members: Member[]
}
// 掲載台帳の行。結んだ支援団体の id を claimedBy に持つ
type Entry = { id: string; name: string; prefectureCode: string | null; website: string | null; corporateNumber: string | null; claimedBy: string | null }
type Contract = {
  id: string; organizationId: string; plan: ContractPlan; status: ContractStatus; startsOn: string | null; endsOn: string | null; requestedAt: string
  contact: ContractView['contact']; invoices: ContractView['invoices']
  assignment: { municipality: string | null; nationwide: boolean; regions: string[]; issueAreas: string[] } | null
}
type Recruit = { id: string; status: 'REQUESTED' | 'CONTACTED'; createdAt: string; handledAt: string | null; caseId: string; entry: { name: string; phone: string | null; website: string | null }; coordinatorId: string }
type Indicator = { code: string; source: 'AI' | 'SELF' | 'ADMIN'; status: 'PROPOSED' | 'CONFIRMED' | 'REJECTED'; confidence: number | null; reason: string | null }
type AdminCase = {
  id: string; displayId: string; title: string; status: string; subjectType: AreaSubject; subjectName: string | null; urgent: boolean; isMinor: boolean; isSensitive: boolean; sensitiveReasons: SensitiveReason[]
  indicators: Indicator[]; classification: { urgent: boolean; sensitive: boolean; model: string | null; generatedAt: string | null; addenda: number } | null
  description: string; addenda: { id: string; body: string; createdAt: string }[]; since: string | null; wish: string | null
  entryChannel: 'DIRECT' | 'SHOP_CODE' | 'LENS' | 'PROXY'; entryCode: string | null; proxyName: string | null; proxyDisplayName: string | null
  locale: string | null; country: string | null; regionName: string | null; city: string | null
  createdAt: string; escalatedAt: string | null; supporterResolvedAt: string | null; resolvedAt: string | null
  offers: { id: string; kind: 'ORGANIZATION' | 'INDIVIDUAL'; name: string; status: string; acceptedOrder: number | null; createdAt: string }[]
  referrals: { status: string; consentedAt: string | null; name: string; phone: string | null; website: string | null }[]
  suggestions: { rank: number; reason: string | null; method: 'AI' | 'RULE'; name: string; phone: string | null; website: string | null }[]
}
type Inquiry = { id: string; display_id: string; role: string | null; name: string | null; email: string; organization: string | null; category: string; message: string; status: string; admin_memo: string | null; created_at: string; users: { display_name: string | null } | null }
type Summary = { case_id: string; content: string; actions: string; aftermath: string; source: string; is_model_case: boolean; created_at: string; cases: { display_id: string } | null }

export type AdminState = { orgs: AdminOrg[]; entries: Entry[]; contracts: Contract[]; recruits: Recruit[]; cases: AdminCase[]; inquiries: Inquiry[]; summaries: Summary[]; news: NewsPost[]; seq: number }

// ---- 見本のデータ ----
// 運営の見本だけの id。k は種類(1 = 団体、2 = 掲載台帳の行、3 = 契約、4 = 請求、5 = 連絡、6 = 問い合わせ、7 = メンバー、8 = お知らせ)
const id = (k: number, n: number) => `77777777-7777-4777-8777-${k}${String(n).padStart(11, '0')}`
const day = (days: number) => todayInTokyo(new Date(Date.now() + days * 86_400_000))
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
const PLAN_MONTHS: Record<ContractPlan, number> = { TRIAL: 6, ANNUAL: 12 }
const PHONE = '000-000-0000'
const SITE = 'https://example.com'
// 相談 1 件の画面で、いちばん多くの欄が出る相談(見本メニューから開く)
export const ADMIN_CASE_ID = uuid(51)

let memberSeq = 0
const member = (displayName: string, role: Member['role'] = 'MEMBER', suspended = false): Member => {
  const n = ++memberSeq
  return { userId: id(7, n), displayName, displayId: `S-${String(n + 40).padStart(5, '0')}`, role, suspended, email: `member${n}@example.com` }
}
const org = (n: number, name: string, orgType: string, status: VettingStatus, daysAgo: number, x: Partial<AdminOrg>): AdminOrg => ({
  id: id(1, n), displayId: `ORG-${String(n).padStart(5, '0')}`, name, orgType, status, appliedAt: hoursAgo(daysAgo * 24), approvedAt: null, note: '', application: { purpose: 'SUPPORT' },
  contactEmail: `org${n}@example.com`, prefecture: null, population: null, photo: false, issueAreas: [], areas: null, members: [], ...x,
})

function orgs(): AdminOrg[] {
  memberSeq = 0
  return [
    org(61, '見本こども学習ひろば', 'NPO', 'APPLIED', 1, {
      photo: true, issueAreas: ['PERSON:4', 'PERSON:1', 'COMMUNITY:4'], areas: { nationwide: false, regionCodes: ['JP-40', 'JP-41'] }, members: [member('みどり', 'OWNER'), member('あおい')],
      application: {
        purpose: 'SUPPORT', directoryEntryId: id(2, 1), staff: '6 人(うち 2 人は週に 3 日)', safeguarding: 'あります。子どもと会うときは 2 人以上で対応し、気になることは毎週の打ち合わせで共有しています。', website: SITE, howFound: '見本市の窓口に置いてあった案内',
        check_care: 'yes', check_care_note: '利用料はいただいていません。\nはじめて来た子にも、いつも来ている子と同じように声をかけています。',
        check_imagine: 'yes', check_imagine_note: '家の事情で勉強の時間が取れない子に、何人も会ってきました。本人の努力だけでは変えられないことがあると感じています。',
        check_consulteeFirst: 'yes', check_consulteeFirst_note: 'ほかの団体のほうが合うときは、そちらを案内しています。',
        check_activity: 'yes', check_activity_note: '週に 3 日、放課後に無料の学習会を開いています。',
        check_direct: 'yes',
        check_barriers: 'discuss', check_barriers_note: '学校との連絡の取り方に悩んでいます。面談で相談させてください。',
      },
    }),
    org(62, '見本法律相談グループ', 'PRO_BONO_LAWYER', 'APPLIED', 3, {
      prefecture: '東京都', issueAreas: ['PERSON:16'], areas: { nationwide: false, regionCodes: ['JP-13', 'JP-14', 'JP-11'] }, members: [member('さくら', 'OWNER')],
      application: { purpose: 'SUPPORT', directoryEntryId: id(2, 2), staff: '3 人', check_care: 'yes', check_imagine: 'yes', check_consulteeFirst: 'discuss', check_activity: 'yes', check_direct: 'discuss', check_barriers: 'yes' },
    }),
    org(63, '見本はたらく人とくらしを支える地域連携ネットワーク 見本県中央事務局', 'COMPANY', 'APPLIED', 6, {
      issueAreas: ['PERSON:8', 'PERSON:4', 'PERSON:3', 'PERSON:10', 'COMPANY:8', 'COMPANY:9', 'COMMUNITY:11'], areas: { nationwide: true, regionCodes: [] }, members: [member('けん', 'OWNER'), member('なお'), member('ゆう')],
      application: {
        purpose: 'SUPPORT', staff: '社員 12 人と、登録している相談員 30 人ほど。相談員は曜日ごとに交代で担当します。', website: `${SITE}/very/long/path/to/the/page/of/this/sample/organization`, howFound: '知り合いの団体からの紹介',
        safeguarding: 'あります。\n1. 相談の内容は、担当した人と責任者だけが見ます。\n2. 18 歳未満の人とは、一対一で会いません。\n3. 心配なことがあったときは、その日のうちに責任者へ伝えます。\n4. 年に 2 回、全員で研修を受けています。',
        check_care: 'yes', check_care_note: '相談は無料で、何度でも受けています。続けていくために、会社の仕事の利益の一部をこの活動にあてています。',
        check_imagine: 'yes', check_imagine_note: '働いていた会社が急になくなり、次の仕事が見つからないまま貯金が減っていく。そういう場面を、相談員の多くが自分のこととして経験しています。\n\n「早く次を探せばいい」と言われるのがつらかった、という声をよく聞きます。私たちは、まず今日と明日の生活をどうするかを一緒に考えることから始めます。',
        check_consulteeFirst: 'discuss', check_consulteeFirst_note: '会社として人の紹介の仕事もしているため、相談と仕事の線引きを面談で確かめたいです。相談に来た人へ、有料のサービスを案内することはありません。',
        check_activity: 'yes', check_activity_note: '平日の夜と土曜日に、オンラインで仕事と生活の相談を受けています。履歴書の書き方、面接の練習、給付の申し込みの付き添いのほか、働き始めてから 3 か月は月に 1 回、様子を聞いています。',
        check_direct: 'yes', check_direct_note: '相談員が直接話を聞きます。',
        check_barriers: 'yes', check_barriers_note: '住んでいる場所によって、使える窓口の数が違うことが壁だと感じています。',
      },
    }),
    org(58, '見本多文化交流の会', 'NGO', 'INTERVIEW', 12, {
      photo: true, note: '面談は来週の水曜の午後で調整中', issueAreas: ['PERSON:10', 'PERSON:16'], areas: { nationwide: false, regionCodes: ['JP-23'] }, members: [member('まりあ', 'OWNER')],
      application: { purpose: 'SUPPORT', directoryEntryId: id(2, 9), staff: '4 人', website: SITE, check_care: 'yes', check_imagine: 'yes', check_consulteeFirst: 'yes', check_activity: 'yes', check_activity_note: '日本語の教室と、役所の書類を一緒に読む会を開いています。', check_direct: 'yes', check_barriers: 'yes' },
    }),
    org(12, ORGS[0].name, ORGS[0].orgType, 'APPROVED', 99, {
      id: ORGS[0].id, approvedAt: hoursAgo(95 * 24), photo: true, issueAreas: ORGS[0].issueAreas, areas: { nationwide: false, regionCodes: ORGS[0].regions }, members: [member('ひかり', 'OWNER'), member('そら'), member('りく', 'MEMBER', true)],
      application: { purpose: 'SUPPORT', directoryEntryId: id(2, 3), staff: '5 人', website: SITE, check_care: 'yes', check_imagine: 'yes', check_consulteeFirst: 'yes', check_activity: 'yes', check_direct: 'yes', check_barriers: 'yes' },
    }),
    // v1 から移った形の団体(purpose と自己採点を持たず、前の項目がある)。承認のあと、掲載台帳の行をまだ結んでいない
    org(4, '見本地域つながりセンター', 'INTERMEDIARY', 'APPROVED', 300, {
      approvedAt: hoursAgo(290 * 24), prefecture: '福岡県', areas: { nationwide: false, regionCodes: ['JP-40', 'JP-43'] }, members: [member('花子', 'OWNER'), member('太郎')],
      application: { directoryEntryId: id(2, 4), activities: '地域の団体どうしをつなぎ、相談の会を開いています。', targets: '若い人の仕事と学び', areas: '福岡県と熊本県' },
    }),
    org(9, '見本まちの応援団', 'OTHER', 'SUSPENDED', 420, { note: '連絡が取れないため停止', areas: { nationwide: false, regionCodes: ['JP-27'] }, application: { purpose: 'SUPPORT', staff: '2 人', check_care: 'yes', check_imagine: 'yes', check_consulteeFirst: 'yes', check_activity: 'discuss', check_direct: 'yes', check_barriers: 'yes' } }),
    org(66, '見本市 暮らし支援係', 'MUNICIPALITY', 'NOT_APPLIED', 2, { prefecture: '福岡県', population: 123_000, members: [member('いずみ', 'OWNER')], application: { purpose: 'CONSULT' } }),
  ]
}

const entries = (): Entry[] => [
  { id: id(2, 1), name: '見本こども学習広場', prefectureCode: 'JP-40', website: SITE, corporateNumber: '0000000000000', claimedBy: null },
  { id: id(2, 2), name: '見本法律相談グループ', prefectureCode: 'JP-13', website: SITE, corporateNumber: null, claimedBy: id(1, 99) },
  { id: id(2, 3), name: ORGS[0].name, prefectureCode: 'JP-40', website: SITE, corporateNumber: '0000000000000', claimedBy: ORGS[0].id },
  { id: id(2, 4), name: '見本地域つながりセンター', prefectureCode: 'JP-40', website: null, corporateNumber: null, claimedBy: null },
]

function contracts(): Contract[] {
  const contact = (department: string) => ({ department, name: '見本 花子', email: 'contact@example.com' })
  const from = (days: number, plan: ContractPlan) => ({ plan, startsOn: day(days), endsOn: contractEndsOn(day(days), PLAN_MONTHS[plan]) })
  return [
    { id: id(3, 1), organizationId: id(1, 66), plan: 'TRIAL', status: 'REQUESTED', startsOn: null, endsOn: null, requestedAt: hoursAgo(30), contact: contact('暮らし支援係'), invoices: [], assignment: { municipality: '見本市', nationwide: false, regions: [], issueAreas: [] } },
    {
      id: id(3, 2), organizationId: id(1, 4), status: 'ACTIVE', ...from(-200, 'ANNUAL'), requestedAt: hoursAgo(215 * 24), contact: contact('若者支援係'),
      // 金額は見本の数字(本物の料金ではない)
      invoices: [{ id: id(4, 2), amountYen: 2000, billedOn: day(-50), dueOn: day(-20), paidOn: null }, { id: id(4, 1), amountYen: 1000, billedOn: day(-195), dueOn: day(-165), paidOn: day(-170) }],
      assignment: { municipality: null, nationwide: false, regions: ['福岡県', '熊本県'], issueAreas: ['PERSON:4', 'PERSON:8'] },
    },
    { id: id(3, 3), organizationId: id(1, 9), status: 'ACTIVE', ...from(-400, 'TRIAL'), requestedAt: hoursAgo(410 * 24), contact: contact('事務局'), invoices: [], assignment: { municipality: null, nationwide: true, regions: [], issueAreas: [] } },
  ]
}

const recruits = (): Recruit[] => [
  { id: id(5, 1), status: 'REQUESTED', createdAt: hoursAgo(20), handledAt: null, caseId: uuid(51), entry: { name: '見本学びの相談所', phone: PHONE, website: SITE }, coordinatorId: id(1, 4) },
  { id: id(5, 2), status: 'CONTACTED', createdAt: hoursAgo(190), handledAt: hoursAgo(160), caseId: uuid(52), entry: { name: '見本商い応援の会', phone: PHONE, website: null }, coordinatorId: id(1, 4) },
]

const cases = (): AdminCase[] => [
  {
    id: ADMIN_CASE_ID, displayId: 'CASE-00051', title: '学校でいやがらせが続き、教室に入れない日が増えている', status: 'MATCHED', subjectType: 'PERSON', subjectName: null, urgent: false, isMinor: true, isSensitive: true, sensitiveReasons: ['MINOR', 'INDICATOR', 'AI'],
    indicators: [
      { code: '10.3.1', source: 'AI', status: 'PROPOSED', confidence: 0.92, reason: '同じ学年の人からの言葉がつらいと書いている' },
      { code: '4.1.2', source: 'AI', status: 'PROPOSED', confidence: 0.81, reason: '教室に入れない日が増えている' },
      { code: '4.3.1', source: 'AI', status: 'REJECTED', confidence: 0.35, reason: null },
      { code: '10.2.1', source: 'ADMIN', status: 'CONFIRMED', confidence: null, reason: null },
    ],
    classification: { urgent: false, sensitive: true, model: '見本のモデル', generatedAt: hoursAgo(70), addenda: 2 },
    description: '高校 1 年です。夏休みのあとから、同じ学年の人たちにいやなことを言われる日が続いています。\n先生に一度話しましたが、あまり変わりませんでした。\n\n教室の前まで行くと、おなかが痛くなります。保健室で過ごして、そのまま帰る日もあります。\n親には、心配をかけたくなくてまだ話せていません。',
    addenda: [
      { id: 'ad1', body: '学校は続けたいです。勉強が遅れていくのも心配です。', createdAt: hoursAgo(76) },
      { id: 'ad2', body: '電話は苦手なので、文字で話せるところがうれしいです。\n平日は 17 時から 20 時くらいなら返事ができます。', createdAt: hoursAgo(70) },
    ],
    since: '夏休みのあとから', wish: '安心して話せる人がほしい。学校を続ける方法を一緒に考えてほしい',
    entryChannel: 'PROXY', entryCode: null, proxyName: ORGS[3].name, proxyDisplayName: 'あおい', locale: 'ja', country: 'JP', regionName: '福岡県', city: '見本市',
    createdAt: hoursAgo(80), escalatedAt: hoursAgo(56), supporterResolvedAt: null, resolvedAt: null,
    offers: [
      { id: 'of1', kind: 'ORGANIZATION', name: ORGS[3].name, status: 'ACCEPTED', acceptedOrder: 1, createdAt: hoursAgo(50) },
      { id: 'of2', kind: 'ORGANIZATION', name: ORGS[2].name, status: 'PENDING', acceptedOrder: null, createdAt: hoursAgo(44) },
      { id: 'of3', kind: 'ORGANIZATION', name: ORGS[4].name, status: 'WITHDRAWN', acceptedOrder: null, createdAt: hoursAgo(40) },
    ],
    referrals: [
      { status: 'CONSENTED', consentedAt: hoursAgo(68), name: '見本子ども相談の家', phone: PHONE, website: SITE },
      { status: 'CONTACTED', consentedAt: hoursAgo(69), name: '見本学びの相談所', phone: PHONE, website: null },
    ],
    suggestions: [
      { rank: 1, reason: '学校に行きづらい人の相談を、文字のやりとりで受けています。', method: 'AI', name: '見本子ども相談の家', phone: PHONE, website: SITE },
      { rank: 2, reason: '学校に戻る方法も、ほかの学び方も一緒に考えています。', method: 'AI', name: '見本学びの相談所', phone: PHONE, website: null },
      { rank: 3, reason: '見本市に住む 18 歳までの人の相談を受けています。', method: 'AI', name: '見本市 子どもの相談窓口', phone: PHONE, website: SITE },
    ],
  },
  {
    // 届けたときに AI が使えず、機微にした会社の相談。毎日の処理で分類し直して、指標の候補が付いた
    id: uuid(52), displayId: 'CASE-00052', title: '売り先が限られ、店の売り上げが伸びない', status: 'OPEN', subjectType: 'COMPANY', subjectName: '見本食堂', urgent: false, isMinor: false, isSensitive: true, sensitiveReasons: ['AI_UNAVAILABLE'],
    indicators: [
      { code: '9.3.1', source: 'AI', status: 'PROPOSED', confidence: 0.88, reason: '売り先が近所の人だけと書いている' },
      { code: '8.2.1', source: 'AI', status: 'PROPOSED', confidence: 0.64, reason: null },
      { code: '9.3.2', source: 'AI', status: 'PROPOSED', confidence: 0.41, reason: '設備を直すお金に触れている' },
    ],
    classification: { urgent: false, sensitive: false, model: '見本のモデル', generatedAt: hoursAgo(28), addenda: 0 },
    description: '家族で小さな食堂をしています。お客さんは近所の人がほとんどで、売り上げが 3 年ほど変わっていません。\n持ち帰りの品を増やして、近くの会社にも届けたいのですが、だれに声をかければよいか分かりません。台所の設備も古く、直すお金をどう用意するかも悩んでいます。',
    addenda: [], since: '3 年ほど前から', wish: null, entryChannel: 'SHOP_CODE', entryCode: 'MIHON-01', proxyName: null, proxyDisplayName: null, locale: 'ja', country: 'JP', regionName: '熊本県', city: null,
    createdAt: hoursAgo(46), escalatedAt: hoursAgo(22), supporterResolvedAt: null, resolvedAt: null,
    offers: [{ id: 'of4', kind: 'INDIVIDUAL', name: '見本 太郎', status: 'EXPIRED', acceptedOrder: null, createdAt: hoursAgo(40) }],
    referrals: [],
    suggestions: [{ rank: 1, reason: null, method: 'RULE', name: '見本商い応援の会', phone: PHONE, website: null }],
  },
]

const inquiries = (): Inquiry[] => {
  const row = (n: number, status: string, hours: number, x: Pick<Inquiry, 'category' | 'message'> & Partial<Inquiry>): Inquiry =>
    ({ id: id(6, n), display_id: `INQ-${String(n).padStart(5, '0')}`, role: null, name: null, email: `inquiry${n}@example.com`, organization: null, status, admin_memo: null, created_at: hoursAgo(hours), users: null, ...x })
  return [
    row(24, 'OPEN', 5, { role: 'PERSON', users: { display_name: 'みどり' }, category: 'ログインの方法を付け替えたい', message: '仕事を辞めて、前のメールアドレスが使えなくなりました。\n新しいアドレスでログインできるようにしてほしいです。所属は「見本くらしの相談室」です。' }),
    row(23, 'OPEN', 29, { name: '見本 花子', organization: '見本となり町の会', category: '支援団体として参加したい', message: '高齢の方の買い物を手伝う活動をしています。\n参加できる団体の決まりと、申し込みから始められるまでにかかる日数を教えてください。面談はオンラインでも受けられますか。' }),
    row(21, 'IN_PROGRESS', 75, { role: 'PERSON', users: { display_name: 'ゆう' }, category: '支え手とのやりとりに困っている', message: '3 日前に送ったメッセージに、まだ返事がありません。\n急いでいるわけではないのですが、届いているか心配です。', admin_memo: '団体の管理の人に連絡済み。返事を待っている' }),
    row(17, 'CLOSED', 260, { name: '見本 太郎', category: 'サービスについて知りたい', message: '相談するのにお金はかかりますか。', admin_memo: '無料であることを返信した' }),
  ]
}

const summaries = (): Summary[] => [
  { case_id: uuid(41), content: '仕事が減って家賃の支払いが遅れそうになり、使える制度と大家への伝え方が分からずに困っていた。', actions: '支援団体が、家賃を補助する制度の申し込みを一緒に進めた。大家への連絡は、伝える内容を先に書き出してから本人が電話した。', aftermath: '制度を使えることになり、同じ家に住み続けている。仕事も週 4 日に増えた。', source: 'AI', is_model_case: true, created_at: hoursAgo(210), cases: { display_id: 'CASE-00041' } },
  { case_id: uuid(38), content: '引っ越してきたばかりで、小さい子どもと過ごす昼間に話せる相手がいなかった。', actions: '近くの親子の集まりを案内した。', aftermath: '', source: 'AI', is_model_case: false, created_at: hoursAgo(620), cases: { display_id: 'CASE-00038' } },
]

function news(): NewsPost[] {
  const at = hoursAgo(8)
  const draft: NewsPostAdmin = {
    id: id(8, 1), category: 'TOPIC', title: '【見本】夜に相談できる窓口が、来月から増えます', status: 'DRAFT', external_url: `${SITE}/news`, created_at: at, updated_at: at,
    body: 'これは見本の下書きです。\n\n## 平日の夜も話せるように\n\n見本市の相談窓口が、来月から平日の 20 時まで開きます。\n\n[要確認: 始まる日]から、予約なしで行けます。',
    // 下書きの公開日は、本物でも空で返る(画面の型は公開したあとの形なので合わせる)
    published_at: null as unknown as string,
  }
  return [draft, ...newsPosts()]
}

export const initialAdmin = (): AdminState => ({ orgs: orgs(), entries: entries(), contracts: contracts(), recruits: recruits(), cases: cases(), inquiries: inquiries(), summaries: summaries(), news: news(), seq: 100 })

// ---- 返す形 ----
const now = () => new Date().toISOString()
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const ok = (body: unknown = { ok: true }): DemoResponse => ({ status: 200, body })
const fail = (status: number, error: string, code?: string): DemoResponse => ({ status, body: { error, code } })
const missing = fail(404, 'Not found')
const invalid = fail(400, '入力を確かめてください', 'INVALID')

const counts = (a: AdminState) => ({
  vetting: a.orgs.filter((o) => o.status === 'APPLIED' || o.status === 'INTERVIEW').length,
  coordinators: a.contracts.filter((c) => c.status === 'REQUESTED').length + a.recruits.filter((r) => r.status === 'REQUESTED').length,
  indicators: a.cases.filter((c) => c.indicators.some((i) => i.status === 'PROPOSED')).length,
  inquiries: a.inquiries.filter((q) => q.status === 'OPEN').length,
})

const claimOf = (a: AdminState, o: AdminOrg): { entry: Entry | undefined; entryId: string | null; state: ClaimState } => {
  const entryId = directoryEntryIdOf(o.application)
  const entry = a.entries.find((e) => e.id === entryId)
  return { entry, entryId, state: claimState(entry ? { kind: 'ORGANIZATION', claimStatus: entry.claimedBy ? 'CLAIMED' : 'UNCLAIMED', claimedOrganizationId: entry.claimedBy } : null, o.id) }
}
function directoryEntry(a: AdminState, o: AdminOrg) {
  const { entry, entryId, state } = claimOf(a, o)
  if (!entryId) return null
  if (!entry || state === 'GONE') return { id: entryId, state: 'GONE' as const }
  return { id: entry.id, name: entry.name, prefectureName: regionNameOf(entry.prefectureCode)?.local ?? null, website: entry.website, corporateNumber: entry.corporateNumber, state }
}
const orgList = (a: AdminState, status: VettingStatus) => ({
  organizations: a.orgs.filter((o) => o.status === status).sort((x, y) => y.appliedAt.localeCompare(x.appliedAt)).map((o) => ({
    id: o.id, display_id: o.displayId, name: o.name, org_type: o.orgType, vetting_status: o.status, vetting_note: o.note || null, applied_at: o.appliedAt, approved_at: o.approvedAt, application: o.application, contact_email: o.contactEmail,
    region_country: 'JP', prefecture: o.prefecture, population: o.population, created_at: o.appliedAt, issue_areas: o.issueAreas, photo_url: o.photo ? photoUrl(o.id) : null, directory_entry: directoryEntry(a, o),
    service_areas: o.areas ? { nationwide: o.areas.nationwide, regionNames: o.areas.regionCodes.map((c) => regionNameOf(c)?.local ?? c) } : null,
  })),
  counts: Object.fromEntries(VETTING_STATUSES.map((s) => [s, a.orgs.filter((o) => o.status === s).length])) as Record<string, number>,
})

function coordinatorList(a: AdminState) {
  const today = todayInTokyo()
  return {
    today,
    // 本契約の年額は決まっていない形にする(料金をこのリポジトリに書かない)
    plans: CONTRACT_PLANS.map((plan) => ({ plan, feeYen: plan === 'TRIAL' ? 0 : null, months: PLAN_MONTHS[plan], endsOn: contractEndsOn(today, PLAN_MONTHS[plan]) })),
    contracts: a.contracts.filter((c) => c.status !== 'DECLINED').flatMap(({ organizationId, ...c }) => {
      const o = a.orgs.find((x) => x.id === organizationId)
      if (!o) return []
      const state: 'REQUESTED' | 'OVER' | 'ACTIVE' | 'UPCOMING' = c.status === 'REQUESTED' ? 'REQUESTED' : isContractOver(c, today) ? 'OVER' : isContractActive(c, today) ? 'ACTIVE' : 'UPCOMING'
      const orgType: CoordinatorOrgType = coordinatorKind(o.orgType) ?? 'INTERMEDIARY'
      return [{
        ...c, state, renewal: c.endsOn ? { startsOn: nextDay(c.endsOn), endsOn: contractEndsOn(nextDay(c.endsOn), PLAN_MONTHS.ANNUAL) } : null,
        organization: { id: o.id, displayId: o.displayId, name: o.name, orgType, suspended: o.status === 'SUSPENDED' },
      }]
    }),
    recruits: a.recruits.map(({ coordinatorId, ...r }) => ({ ...r, caseDisplayId: a.cases.find((c) => c.id === r.caseId)?.displayId ?? null, coordinatorName: a.orgs.find((o) => o.id === coordinatorId)?.name ?? null })),
  }
}

const indicatorText = (c: AdminCase, code: string) => optionsFor(c.subjectType).find((o) => o.id === code)?.text ?? code
const indicatorCases = (a: AdminState) => ({
  cases: a.cases.filter((c) => c.indicators.some((i) => i.status === 'PROPOSED')).map((c) => ({
    id: c.id, displayId: c.displayId, title: c.title, status: c.status, subjectType: c.subjectType, summary: c.description.slice(0, 200),
    proposed: c.indicators.filter((i) => i.status === 'PROPOSED').map((i) => ({ code: i.code, text: indicatorText(c, i.code), source: i.source, confidence: i.confidence, reason: i.reason })),
    confirmed: c.indicators.filter((i) => i.status === 'CONFIRMED').map((i) => ({ code: i.code, text: indicatorText(c, i.code) })),
  })),
})

function caseView({ offers, referrals, suggestions, ...c }: AdminCase) {
  const full = { ...c, offers, referrals, suggestions }
  return {
    case: {
      ...c, indicatorsBy: 'AI' as const,
      // 分野は、届けたときに AI が選んだ指標から決まる
      areas: areaLabels(c.subjectType, c.indicators.filter((i) => i.source === 'AI').map((i) => i.code)),
      indicators: c.indicators.map((i) => ({ ...i, text: indicatorText(full, i.code) })),
    },
    offers, referrals, suggestions,
  }
}

const statsView = (a: AdminState) => ({
  thisMonth: 38, resolvedRate: 71, unmatched: a.cases.filter((c) => c.status === 'OPEN' && c.escalatedAt).length + 5,
  supporters: { organizations: a.orgs.filter((o) => o.status === 'APPROVED').length + ORGS.length - 1, individuals: 14 },
  waitingByIndicator: [['8.5.2', 9], ['1.2.1', 7], ['4.1.2', 6], ['5.4.1', 5], ['11.1.1', 4], ['10.3.1', 3], ['9.3.1', 2], ['4.4.1', 2], ['16.6.2', 1], ['3.8.2', 1]] as [string, number][],
})

const accountList = (a: AdminState, q: string) => ({
  organizations: !q ? [] : a.orgs.filter((o) => isSupporterPurpose(o.application) && o.name.toLowerCase().includes(q.toLowerCase())).sort((x, y) => x.name.localeCompare(y.name, 'ja')).slice(0, 20).map((o) => ({
    id: o.id, displayId: o.displayId, name: o.name, vettingStatus: o.status as string,
    members: o.members.map((m) => ({ userId: m.userId, displayName: m.displayName, displayId: m.displayId, role: m.role, suspended: m.suspended })),
  })),
})

const newsList = (a: AdminState) => ({
  // 下書き(公開日が空)が先、あとは公開日の新しい順
  posts: [...a.news].sort((x, y) => Number(Boolean(x.published_at)) - Number(Boolean(y.published_at)) || (y.published_at ?? '').localeCompare(x.published_at ?? '') || y.created_at.localeCompare(x.created_at))
    .map((n) => ({ id: n.id, category: n.category, title: n.title, external_url: n.external_url, status: n.status, published_at: n.published_at, created_at: n.created_at, updated_at: n.updated_at })),
})

// ---- 操作 ----
type Body = Record<string, unknown>

// 結べたら、行の名前を申し込みの名前に合わせる(src/lib/server/directoryClaim.ts の linkDirectoryEntry)
function link(a: AdminState, o: AdminOrg): ClaimState {
  const { entry, state } = claimOf(a, o)
  if (!entry || state === 'GONE' || state === 'TAKEN') return state
  Object.assign(entry, { claimedBy: o.id, name: o.name })
  return 'LINKED'
}

function patchOrg(a: AdminState, o: AdminOrg, body: Body): DemoResponse {
  const { entryId, state } = claimOf(a, o)
  if (body.directoryEntry && !entryId) return fail(400, '選んだ行がありません', 'NO_ENTRY')
  if (body.directoryEntry === 'UNLINK') {
    if (state === 'LINKED') return fail(409, '結んだあとの行は、この画面では外せません', 'ALREADY_LINKED')
    o.application = withDirectoryEntry(o.application, null) as Record<string, string>
  }
  if (body.directoryEntry === 'LINK' && (!isVettedPurpose(o.application) || o.status !== 'APPROVED')) return fail(400, '結ぶのは承認した支援団体だけです', 'NOT_APPROVED')
  if (body.vettingStatus !== undefined) {
    const next = body.vettingStatus
    if (!isVettingStatus(next)) return invalid
    if (!vettingTargets(o.application).includes(next)) return fail(400, isVettedPurpose(o.application) ? 'この状態にはできません' : 'この団体は、止めるか止めるのを解くだけです', 'NOT_ALLOWED')
    o.status = next
    if (next === 'APPROVED') o.approvedAt = now()
  }
  if (typeof body.note === 'string') o.note = body.note
  const links = Boolean(entryId) && isVettedPurpose(o.application) && (body.directoryEntry === 'LINK' || body.vettingStatus === 'APPROVED')
  return ok({ ok: true, directoryLink: links ? link(a, o) : null })
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
function patchContract(a: AdminState, c: Contract, body: Body): DemoResponse {
  const { action } = body
  const today = todayInTokyo()
  const requested = action === 'CONFIRM' || action === 'DECLINE'
  if (!requested && action !== 'CHANGE_PERIOD' && action !== 'RENEW' && action !== 'END') return invalid
  if (c.status !== (requested ? 'REQUESTED' : 'ACTIVE')) return fail(409, 'いまの状態ではできません', 'WRONG_STATE')
  if (action === 'DECLINE') { c.status = 'DECLINED'; return ok() }
  if (action === 'END') {
    // 途中で終えたら、終了日を今日にする(始まる前なら開始日のまま)
    if (c.startsOn && c.startsOn > today) c.endsOn = c.startsOn
    else if (c.endsOn && c.endsOn > today) c.endsOn = today
    c.status = 'ENDED'
    return ok()
  }
  const startsOn = text(body.startsOn)
  const endsOn = text(body.endsOn)
  if (!DAY.test(startsOn) || !DAY.test(endsOn) || startsOn > endsOn) return invalid
  const overlaps = a.contracts.some((x) => x.organizationId === c.organizationId && x.status === 'ACTIVE' && (action === 'RENEW' || x.id !== c.id) && x.startsOn !== null && x.endsOn !== null && x.startsOn <= endsOn && x.endsOn >= startsOn)
  if (overlaps) return fail(409, 'この契約の期間が、この団体のほかの契約と重なっています。開始日と終了日を確かめてください。', 'OVERLAP')
  if (action === 'RENEW') {
    a.contracts = [{ ...c, id: id(3, ++a.seq), plan: 'ANNUAL', startsOn, endsOn, requestedAt: now(), invoices: [] }, ...a.contracts]
    return ok()
  }
  if (action === 'CONFIRM') {
    const plan = CONTRACT_PLANS.find((p) => p === body.plan)
    if (!plan || body.signed !== true) return invalid
    Object.assign(c, { plan, status: 'ACTIVE' })
    // 相談のための団体は、確認したときに契約の団体に変える
    const o = a.orgs.find((x) => x.id === c.organizationId)
    if (o && !isSupporterPurpose(o.application)) o.application = { ...o.application, purpose: 'COORDINATOR' }
  }
  Object.assign(c, { startsOn, endsOn })
  return ok()
}

function decideIndicator(a: AdminState, body: Body): DemoResponse {
  const c = a.cases.find((x) => x.id === body.caseId)
  const code = text(body.code)
  if (!c || !/^\d{1,2}\.[0-9a-z]{1,2}\.\d{1,2}$/.test(code)) return invalid
  if (body.decision === 'ADD') {
    c.indicators = [...c.indicators.filter((i) => !(i.code === code && i.source === 'ADMIN')), { code, source: 'ADMIN', status: 'CONFIRMED', confidence: null, reason: null }]
    return ok()
  }
  if (body.decision !== 'CONFIRM' && body.decision !== 'REJECT') return invalid
  for (const i of c.indicators) if (i.code === code && i.status === 'PROPOSED') i.status = body.decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED'
  return ok()
}

function changeEmail(a: AdminState, body: Body): DemoResponse {
  const email = normalizeEmail(text(body.email))
  if (body.confirmedWithOrganization !== true) return invalid
  if (!email) return fail(400, 'メールアドレスの形を確かめてください', 'INVALID_EMAIL')
  const o = a.orgs.find((x) => x.id === body.organizationId)
  const m = o?.members.find((x) => x.userId === body.userId)
  const blocker = adminEmailChangeBlocker({ user: m ? { role: 'PERSON', isSuspended: m.suspended } : null, organization: o ? { application: o.application, status: 'ACTIVE' } : null, membershipStatus: m ? 'ACTIVE' : null })
  if (blocker || !m) return fail(409, 'この人のメールアドレスは変えられません', blocker ?? 'NO_USER')
  if (m.email === email) return fail(409, '今のメールアドレスと同じです', 'SAME')
  if (a.orgs.some((x) => x.members.some((y) => y.email === email))) return fail(409, 'このメールアドレスは、ほかのアカウントで使われています', 'TAKEN')
  m.email = email
  return ok()
}

const httpUrl = (v: unknown): URL | null => {
  try {
    const url = new URL(text(v).trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

// 作る・直す。断る決まりは src/lib/news/adminInput.ts と同じ(サーバー専用の部品なので、ここに書き直す)
function saveNews(a: AdminState, current: NewsPost | null, body: Body): DemoResponse {
  const title = text(body.title).trim()
  const content = text(body.body).replace(/\r\n?/g, '\n').trim()
  const link = httpUrl(body.external_url)
  if (!isNewsCategory(body.category)) return fail(400, '種別が不正です')
  if (!title) return fail(400, 'タイトルを入力してください')
  if (text(body.external_url).trim() && !link) return fail(400, '外部リンクは http(s):// から始まるURLにしてください')
  if (!content && !link) return fail(400, '本文か外部リンクのどちらかは必要です')
  const status = isNewsStatus(body.status) ? body.status : 'DRAFT'
  if (status === 'PUBLISHED' && hasUnresolvedPlaceholder(title, content)) return fail(400, '「[要確認]」が残っています。埋めてから公開してください(下書きとしては保存できます)')
  const date = text(body.published_at)
  const publishedAt = date ? new Date(DAY.test(date) ? `${date}T00:00:00+09:00` : date).toISOString() : status === 'PUBLISHED' ? now() : null
  const post: NewsPostAdmin = {
    id: current?.id ?? id(8, ++a.seq), category: body.category, title, body: content, external_url: link?.toString() ?? null, status,
    published_at: publishedAt as string, created_at: current?.created_at ?? now(), updated_at: now(),
  }
  a.news = current ? a.news.map((n) => (n.id === post.id ? post : n)) : [post, ...a.news]
  return ok({ post })
}

function handleNews(a: AdminState, method: string, rest: string, body: Body): DemoResponse {
  if (rest === '') return method === 'POST' ? saveNews(a, null, body) : ok(newsList(a))
  if (rest === '/draft') {
    if (!isNewsCategory(body.category)) return fail(400, '種別が不正です')
    const materials = (body.materials ?? {}) as Body
    if (!text(materials.notes).trim() && !text(materials.pageText).trim()) return fail(400, '材料を入力してください', 'EMPTY_MATERIALS')
    return ok({
      draft: {
        title: `【見本】${NEWS_CATEGORY_META[body.category].labelJa}の下書きの題です`,
        body: 'これは見本の下書きです。見本版では AI を呼ばないので、どの材料を入れても同じ文が入ります。\n\n## はじめの見出し\n\n入力した材料から、AI がここに本文を書きます。\n\n[要確認: 日付と場所]\n\n材料にないことは、このように [要確認] と残ります。書き換えてから公開してください。',
      },
    })
  }
  if (rest === '/fetch-page') {
    const urls = [...new Set((Array.isArray(body.urls) ? body.urls : []).map((u) => text(u).trim()).filter(Boolean))]
    if (urls.length === 0) return fail(400, 'URL を入力してください')
    if (urls.length > NEWS_SOURCE_URLS_MAX) return fail(400, `URL は ${NEWS_SOURCE_URLS_MAX} つまでです`)
    return ok({ pages: urls.map((url) => (httpUrl(url) ? { ok: true, url, title: '見本のページ', text: 'これは見本の文です。見本版では、入力した URL のページを読みに行きません。' } : { ok: false, url, reason: 'URL の形が正しくありません' })) })
  }
  if (rest === '/link-preview') {
    const url = httpUrl(body.url)
    if (!url) return fail(400, 'URL が不正です')
    const preview: LinkPreview = { url: text(body.url).trim(), hostname: url.hostname, title: '見本のページの題', description: 'リンク先のページの説明が、ここに出ます。見本版では、リンク先を読みに行きません。', image: photoUrl(ORGS[0].id), siteName: '見本のサイト' }
    return ok({ preview })
  }
  const post = a.news.find((n) => `/${n.id}` === rest)
  if (!post) return fail(404, 'お知らせが見つかりません(削除された可能性があります)')
  if (method === 'PATCH') return saveNews(a, post, body)
  if (method === 'DELETE') { a.news = a.news.filter((n) => n !== post); return ok({ success: true }) }
  return ok({ post })
}

// p は /api/admin のあとのパス
export function handleAdmin(a: AdminState, method: string, p: string, q: URLSearchParams, body: Body): DemoResponse {
  let m: RegExpExecArray | null
  if (p === '/counts') return ok(counts(a))
  if (p === '/stats') return ok(statsView(a))

  if (p === '/orgs') {
    const status = q.get('status') ?? 'APPLIED'
    return isVettingStatus(status) ? ok(orgList(a, status)) : fail(400, 'Invalid status')
  }
  if ((m = /^\/orgs\/([^/]+)(\/photo)?$/.exec(p))) {
    const [, orgId, photo] = m
    const o = a.orgs.find((x) => x.id === orgId)
    if (!o) return missing
    if (photo && method === 'DELETE') { o.photo = false; return ok() }
    return method === 'PATCH' && !photo ? patchOrg(a, o, body) : missing
  }

  if (p === '/coordinators') return ok(coordinatorList(a))
  if ((m = /^\/coordinators\/recruits\/([^/]+)$/.exec(p))) {
    const r = a.recruits.find((x) => x.id === m?.[1] && x.status === 'REQUESTED')
    if (!r) return missing
    Object.assign(r, { status: 'CONTACTED', handledAt: now() })
    return ok()
  }
  if ((m = /^\/coordinators\/invoices\/([^/]+)$/.exec(p))) {
    const invoice = a.contracts.flatMap((c) => c.invoices).find((i) => i.id === m?.[1])
    if (!invoice) return missing
    if (body.paidOn !== null && !DAY.test(text(body.paidOn))) return invalid
    invoice.paidOn = body.paidOn === null ? null : text(body.paidOn)
    return ok()
  }
  if ((m = /^\/coordinators\/([^/]+)(\/invoices)?$/.exec(p))) {
    const [, contractId, invoices] = m
    const c = a.contracts.find((x) => x.id === contractId)
    if (!c) return missing
    if (!invoices) return patchContract(a, c, body)
    const { amountYen, billedOn, dueOn } = body
    if (typeof amountYen !== 'number' || !Number.isInteger(amountYen) || amountYen <= 0 || !DAY.test(text(billedOn)) || !DAY.test(text(dueOn)) || text(billedOn) > text(dueOn)) return invalid
    if (c.status !== 'ACTIVE' && c.status !== 'ENDED') return fail(409, '契約を確認してから記録してください', 'WRONG_STATE')
    c.invoices = [{ id: id(4, ++a.seq), amountYen, billedOn: text(billedOn), dueOn: text(dueOn), paidOn: null }, ...c.invoices].sort((x, y) => y.billedOn.localeCompare(x.billedOn))
    return ok()
  }

  if (p === '/indicators') return method === 'POST' ? decideIndicator(a, body) : ok(indicatorCases(a))
  if ((m = /^\/cases\/([^/]+)$/.exec(p))) {
    const c = a.cases.find((x) => x.id === m?.[1])
    if (!c) return missing
    if (method !== 'PATCH') return ok(caseView(c))
    if (typeof body.sensitive !== 'boolean') return invalid
    const next = setSensitivityByAdmin(c.sensitiveReasons, body.sensitive)
    Object.assign(c, { isSensitive: next.isSensitive, sensitiveReasons: next.reasons })
    return ok({ isSensitive: next.isSensitive, sensitiveReasons: next.reasons })
  }

  if (p === '/inquiries') {
    if (method !== 'PATCH') return ok({ inquiries: a.inquiries.filter((x) => !q.get('status') || x.status === q.get('status')), open_count: counts(a).inquiries })
    const inquiry = a.inquiries.find((x) => x.id === body.id)
    if (!inquiry) return missing
    if (body.status !== undefined && !['OPEN', 'IN_PROGRESS', 'CLOSED'].includes(text(body.status))) return fail(400, 'Invalid status')
    if (body.status !== undefined) inquiry.status = text(body.status)
    if (typeof body.admin_memo === 'string') inquiry.admin_memo = body.admin_memo
    return ok()
  }

  if (p === '/summaries') {
    if (method !== 'PATCH') return ok({ summaries: a.summaries })
    const summary = a.summaries.find((x) => x.case_id === body.caseId)
    if (!summary || typeof body.isModelCase !== 'boolean') return invalid
    summary.is_model_case = body.isModelCase
    return ok()
  }

  if (p === '/accounts') return ok(accountList(a, (q.get('q') ?? '').trim()))
  if (p === '/accounts/email') return changeEmail(a, body)
  if (p === '/news' || p.startsWith('/news/')) return handleNews(a, method, p.slice('/news'.length), body)
  return missing
}
