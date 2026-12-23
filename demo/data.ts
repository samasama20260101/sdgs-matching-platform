// 見本版(#219)のデータ。人・団体・自治体の名前はすべて架空で、「見本」を付ける
import type { SupportCaseItem } from '@/lib/server/supportCases'
import type { ConsulteeCaseView, ConsulteeOffer } from '@/lib/server/consulteeView'
import type { StatsCase } from '@/lib/domain/coordinatorStats'
import { optionsFor } from '@/lib/domain/intake'
import type { NewsPost } from '@/lib/constants/news'

export const ME = '22222222-2222-4222-8222-222222222222'
export const uuid = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

export const PREFECTURES = ([['北海道', 'Hokkaido'], ['青森県', 'Aomori'], ['岩手県', 'Iwate'], ['宮城県', 'Miyagi'], ['秋田県', 'Akita'], ['山形県', 'Yamagata'], ['福島県', 'Fukushima'], ['茨城県', 'Ibaraki'], ['栃木県', 'Tochigi'], ['群馬県', 'Gunma'], ['埼玉県', 'Saitama'], ['千葉県', 'Chiba'], ['東京都', 'Tokyo'], ['神奈川県', 'Kanagawa'], ['新潟県', 'Niigata'], ['富山県', 'Toyama'], ['石川県', 'Ishikawa'], ['福井県', 'Fukui'], ['山梨県', 'Yamanashi'], ['長野県', 'Nagano'], ['岐阜県', 'Gifu'], ['静岡県', 'Shizuoka'], ['愛知県', 'Aichi'], ['三重県', 'Mie'], ['滋賀県', 'Shiga'], ['京都府', 'Kyoto'], ['大阪府', 'Osaka'], ['兵庫県', 'Hyogo'], ['奈良県', 'Nara'], ['和歌山県', 'Wakayama'], ['鳥取県', 'Tottori'], ['島根県', 'Shimane'], ['岡山県', 'Okayama'], ['広島県', 'Hiroshima'], ['山口県', 'Yamaguchi'], ['徳島県', 'Tokushima'], ['香川県', 'Kagawa'], ['愛媛県', 'Ehime'], ['高知県', 'Kochi'], ['福岡県', 'Fukuoka'], ['佐賀県', 'Saga'], ['長崎県', 'Nagasaki'], ['熊本県', 'Kumamoto'], ['大分県', 'Oita'], ['宮崎県', 'Miyazaki'], ['鹿児島県', 'Kagoshima'], ['沖縄県', 'Okinawa']] as const)
  .map(([name_local, name_en], i) => ({ code: `JP-${String(i + 1).padStart(2, '0')}`, name_local, name_en }))
export const regionNameOf = (code: string | null) => {
  const r = PREFECTURES.find((p) => p.code === code)
  return r ? { local: r.name_local, en: r.name_en } : null
}

// ---- 支援団体 ----
export type DemoOrg = { id: string; name: string; orgType: string; bio: string; regions: string[]; nationwide: boolean; issueAreas: string[]; photo: boolean; resolved: number; thanks: number; joined: number }
const org = (n: number, name: string, orgType: string, regions: string[], issueAreas: string[], bio: string, x: Partial<DemoOrg> = {}): DemoOrg =>
  ({ id: `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`, name, orgType, bio, regions, nationwide: regions.length === 0, issueAreas, photo: false, resolved: 0, thanks: 0, joined: 90 + n * 9, ...x })
export const ORGS: DemoOrg[] = [
  org(1, '見本くらしの相談室', 'NPO', ['JP-40', 'JP-43'], ['PERSON:1', 'PERSON:11'], '家賃や生活費の相談を受けています。\nはじめての方も、話せる範囲でかまいません。必要なときは窓口まで一緒に行きます。', { photo: true, resolved: 24, thanks: 17 }),
  org(2, '見本住まいサポート', 'NPO', ['JP-40'], ['PERSON:11'], '住まいを失わないための相談と、引っ越し先探しの手伝いをしています。', { resolved: 11, thanks: 6 }),
  org(3, '見本若者のしごと応援会', 'NPO', ['JP-40', 'JP-41', 'JP-43'], ['PERSON:4', 'PERSON:8'], '働くこと・学ぶことに迷う若い人の相談を受けています。履歴書の書き方から、職場の見学まで付き合います。', { photo: true, resolved: 32, thanks: 21 }),
  org(4, '見本まなびの広場', 'COMMUNITY', ['JP-40'], ['PERSON:4', 'COMMUNITY:4'], '学校に行きづらい子どもの居場所を、週に 3 日開いています。', { photo: true, resolved: 9, thanks: 12 }),
  org(5, '見本学び直しネットワーク', 'NPO', [], ['PERSON:4', 'PERSON:10'], '大人の学び直しと、夜に通える学校の情報を届けています。オンラインで全国から相談できます。', { resolved: 15, thanks: 8 }),
  org(6, '見本ケアの会', 'NPO', ['JP-40', 'JP-13'], ['PERSON:3', 'PERSON:5'], '家族の介護をしている人の集まりです。制度の使い方と、仕事との両立の相談を受けています。', { resolved: 18, thanks: 14 }),
  org(7, '見本まちづくり株式会社', 'COMPANY', ['JP-14'], ['COMMUNITY:11', 'COMPANY:8'], '商店街の空き店舗の使い方を、地域の人と一緒に考えます。', { resolved: 5, thanks: 3 }),
  org(8, '見本多言語サポートセンター', 'NPO', [], ['PERSON:10', 'PERSON:16'], '日本語に不安のある人の相談を、やさしい日本語・英語・スペイン語で受けています。', { resolved: 21, thanks: 16 }),
]
export const MY_ORG_ID = '11111111-1111-4111-8111-111111111111'

// ---- 相談(支える側から見える受付中の相談) ----
export type PoolCase = { item: SupportCaseItem; description: string; since: string | null; wish: string | null; addenda: { id: string; body: string; createdAt: string }[] }
const pool = (n: number, title: string, description: string, goals: number[], region: string, hours: number, x: { item?: Partial<SupportCaseItem>; since?: string; wish?: string; addenda?: PoolCase['addenda'] } = {}): PoolCase => ({
  description, since: x.since ?? null, wish: x.wish ?? null, addenda: x.addenda ?? [],
  item: {
    id: uuid(n), locked: false, title, firstIndicator: null, status: 'OPEN', subjectType: 'PERSON', subjectName: null, indicators: [], areaGoals: goals,
    urgent: false, isMinor: false, isSensitive: false, regionCode: region, regionName: regionNameOf(region), country: 'JP', language: 'ja', waitingHours: hours, offersCount: 0,
    myOfferStatus: null, createdAt: hoursAgo(hours), canOffer: true, offerBlock: null, match: { area: true, region: true }, ...x.item,
  },
})
export const poolCases = (): PoolCase[] => [
  pool(1, '大学を卒業したあと、働く先も学び先も決まっていない', '春に大学を卒業しましたが、就職先が決まらないまま半年がたちました。\n資格の勉強もしたいのですが、何から始めればよいか分かりません。', [4, 8], 'JP-40', 74, { since: '半年くらい前から', wish: '次に何をするかを一緒に考えてほしい', addenda: [{ id: 'a1', body: '平日の夕方なら話せます。', createdAt: hoursAgo(50) }] }),
  pool(2, '仕事に必要な資格の勉強を続けるお金が足りず、どこに相談したらよいか分からない', '介護の仕事をしながら資格の学校に通っています。\n夜勤が減って、来月の学費が払えそうにありません。途中でやめたくないです。', [4, 1], 'JP-43', 52, { wish: '学費を分けて払う方法や、使える制度を知りたい', item: { match: { area: true, region: false } } }),
  pool(4, '不登校の子どもの居場所を探している', '中学 2 年の子どもが、秋から学校に行けていません。\n家の外で安心して過ごせる場所があれば、親子で見に行きたいです。', [4], 'JP-40', 40, { since: '9 月から', item: { isMinor: true, offersCount: 1 } }),
  pool(5, '夜間の学校に通いたいが、仕事の時間と合わない', '中学を出てからずっと働いてきました。\n高校の勉強をしたいのですが、仕事が 19 時まであり、通える学校が見つかりません。', [4, 8, 10], 'JP-13', 30, { wish: '通い方の例を聞きたい', item: { match: null, offersCount: 2 } }),
  pool(6, '商店街の空き店舗を、若い人が使える場所にしたい', '商店街の空き店舗が 5 軒になりました。\n若い人が集まれる場所にしたいのですが、だれに声をかければよいか分かりません。', [11], 'JP-14', 21, { item: { subjectType: 'COMMUNITY', subjectName: '見本町内会', match: null } }),
  pool(8, '人が足りず、店を続けられるか不安', '家族で小さな食堂をしています。\n去年から働く人が見つからず、休む日が増えました。求人の出し方から相談したいです。', [8], 'JP-40', 33, { item: { subjectType: 'COMPANY', subjectName: '見本食堂', match: { area: false, region: true } } }),
  pool(9, '日本語の書類が読めず、手続きが進まない', '市役所から届いた書類が読めません。\nいつまでに何を出せばよいか、一緒に見てくれる人をさがしています。', [10, 16], 'JP-23', 46, { item: { match: null, language: 'es' } }),
  pool(10, '父の介護で、仕事を辞めるか迷っている', '父の介護が始まり、早退が続いています。\n辞めずに続ける方法があるなら知りたいです。', [3, 8], 'JP-40', 28, { since: '2 か月前から', item: { match: { area: true, region: true } } }),
  pool(11, '高校の学費を払えず、退学を考えている', '父の仕事がなくなり、学費を 3 か月払えていません。\n先生にはまだ話せていません。', [1, 4], 'JP-41', 36, { item: { isMinor: true, match: { area: true, region: false } } }),
  pool(12, '引っ越してから、近くに話せる人がいない', '夫の転勤で引っ越してきました。\n小さい子どもと 2 人で過ごす日が多く、話せる相手がほしいです。', [3, 11], 'JP-43', 31, { item: { match: { area: false, region: true } } }),
  pool(13, '職業訓練を受けたいが、子どもを預ける先がない', '訓練に申し込みたいのですが、子どもを預けられる所が見つかりません。', [4, 5], 'JP-40', 27, { item: { match: { area: true, region: true } } }),
  pool(14, '図書館の学習支援を手伝う人をさがしている', '週に 1 回、図書館で中学生の勉強をみています。\n教える人が 2 人しかおらず、続けられるか心配です。', [4], 'JP-40', 26, { item: { subjectType: 'COMMUNITY', subjectName: '見本図書館友の会', match: { area: true, region: true } } }),
  pool(15, 'パソコンが使えず、応募できる仕事が少ない', '工場の仕事が長く、パソコンをほとんど使ったことがありません。\n応募の画面でつまずいてしまいます。', [4, 8], 'JP-41', 25, { item: { match: { area: true, region: false } } }),
]
// もう支援している相談
export const supportedCase = (): PoolCase => pool(7, 'アルバイトを掛け持ちしていて、体がもたない', '昼と夜で二つの仕事をしていて、眠る時間が足りません。\n減らしたいのですが、減らすと家賃が払えません。', [8, 3], 'JP-40', 200, { item: { status: 'MATCHED', myOfferStatus: 'ACCEPTED', offersCount: 1, canOffer: false } })

// ---- 相談する人の相談 ----
export const offerOf = (o: DemoOrg, message: string, x: Partial<ConsulteeOffer> = {}): ConsulteeOffer =>
  ({ id: `offer-${o.id.slice(-2)}`, status: 'PENDING', kind: 'ORGANIZATION', name: o.name, photoUrl: o.photo ? photoUrl(o.id) : null, orgType: o.orgType, approved: true, phoneVerified: false, remoteOk: false, message, acceptedOrder: null, invitedByName: null, createdAt: hoursAgo(5), ...x })
export const myCase = (n: number, title: string, description: string, x: Partial<ConsulteeCaseView> = {}): ConsulteeCaseView =>
  ({ id: uuid(n), displayId: `C-${n}`, title, status: 'OPEN', subjectType: 'PERSON', subjectName: null, description, addenda: [], indicators: [], indicatorTexts: [], since: null, wish: null, isMinor: false, urgent: false, createdAt: hoursAgo(50), supporterResolvedAt: null, resolvedAt: null, regionCode: 'JP-40', country: 'JP', offers: [], acceptedCount: 0, maxSupporters: 3, consentedReferralIds: [], thanked: false, ...x })
export const myCases = (): ConsulteeCaseView[] => [
  myCase(21, '家賃の支払いが遅れそうで、どうしたらよいか分からない', '仕事が減って、来月の家賃が払えないかもしれません。\n大家さんにどう話せばよいか、使える制度があるのかも分かりません。', {
    since: '先月から',
    offers: [
      offerOf(ORGS[0], '家賃の支払いが遅れそうなときに使える制度があります。大家さんへの伝え方も、一緒に考えられます。', { remoteOk: true }),
      offerOf(ORGS[1], '住まいを失わないための相談を受けています。まず状況を聞かせてください。'),
    ],
  }),
  myCase(22, '父の介護と仕事の両立がつらい', '父の介護が始まって、仕事を早退する日が続いています。\n休める制度があるのか知りたいです。', { status: 'MATCHED', createdAt: hoursAgo(480), acceptedCount: 1, offers: [offerOf(ORGS[5], '同じ立場の人の集まりもあります。まずは話を聞かせてください。', { status: 'ACCEPTED', acceptedOrder: 1 })] }),
  myCase(24, '子どもが学校に行きづらく、昼間に過ごせる場所を探している', '春から学校に行けない日が増えました。\n昼間に安心して過ごせる場所を探しています。', { status: 'MATCHED', createdAt: hoursAgo(700), supporterResolvedAt: hoursAgo(26), acceptedCount: 1, offers: [offerOf(ORGS[3], '週に 3 日、居場所を開いています。まずは見学に来てください。', { status: 'ACCEPTED', acceptedOrder: 1 })] }),
  myCase(25, '外国から来た家族の手続きが分からない', '海外から来た家族の、市役所の手続きが分かりません。\n英語で相談できる所を探しています。', { status: 'MATCHED', createdAt: hoursAgo(300), acceptedCount: 1, offers: [offerOf(ORGS[7], '英語とスペイン語で相談を受けています。', { status: 'ACCEPTED', acceptedOrder: 1 })] }),
  myCase(23, '子どもの進学のお金について', '高校の入学にかかるお金の準備が間に合いません。', { status: 'RESOLVED', createdAt: hoursAgo(1900), resolvedAt: hoursAgo(1200), acceptedCount: 1, thanked: true, offers: [offerOf(ORGS[0], '使える奨学金を一緒に調べられます。', { status: 'ACCEPTED', acceptedOrder: 1 })] }),
]

// ---- 集計(届いた相談の地域と社会課題のちらばり) ----
const WEIGHTS: [string, number][] = [['JP-01', 22], ['JP-04', 14], ['JP-11', 18], ['JP-13', 90], ['JP-14', 30], ['JP-23', 40], ['JP-26', 12], ['JP-27', 60], ['JP-34', 16], ['JP-38', 7], ['JP-40', 34], ['JP-43', 9], ['JP-47', 6]]
// 種類ごとに、よく届く社会課題(ゴールの番号)。その番号の選択肢の 1 つ目を付ける
const GOALS = { PERSON: [4, 1, 8, 3, 10, 4, 16], COMPANY: [8, 9, 8], COMMUNITY: [11, 4, 11] }
const codeOf = (subject: keyof typeof GOALS, i: number) => {
  const goal = GOALS[subject][i % GOALS[subject].length]
  return optionsFor(subject).find((o) => o.category === goal)?.id ?? ''
}
export const statsCases = (share: number): StatsCase[] => WEIGHTS.flatMap(([regionCode, n]) => Array.from({ length: Math.round(n * share) }, (_, i): StatsCase => {
  const subjectType = i % 9 === 7 ? 'COMPANY' : i % 9 === 8 ? 'COMMUNITY' : 'PERSON'
  return { subjectType, indicatorCodes: [codeOf(subjectType, i)], regionCode, municipalityCode: null, municipalityParentCode: null, status: i % 5 === 0 ? 'RESOLVED' : i % 3 === 0 ? 'MATCHED' : 'OPEN', hasOffer: i % 3 === 0 || i % 5 === 0 || i % 11 === 1 }
}))

// ---- お知らせ ----
const news = (n: number, category: NewsPost['category'], days: number, title: string, body: string): NewsPost => {
  const at = hoursAgo(days * 24)
  return { id: `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`, category, title, body, external_url: null, published_at: at, status: 'PUBLISHED', created_at: at, updated_at: at }
}
export const newsPosts = (): NewsPost[] => [
  news(1, 'INTERVIEW', 4, '【見本】駅前で居場所を開いて三年。「来なくなった子が、いちばん気になる」', 'これは見本の記事です。実在の団体の話ではありません。\n\n## はじまりは、空いていた一部屋\n\n駅前の古い建物の 2 階に、机を 4 つ置いたのがはじまりでした。最初の月に来たのは 2 人だけだったそうです。\n\n## 話さなくてもいい場所にする\n\n何かを相談しに来なくてもかまいません。本を読んで帰るだけの子もいます。'),
  news(2, 'SUPPORTER_JOINED', 9, '【見本】見本くらしの相談室が、支援団体として参加しました', 'これは見本の記事です。\n\n家賃や生活費の相談を受けている団体が参加しました。はじめての方も、話せる範囲でかまいません。'),
  news(3, 'NOTICE', 16, '【見本】年末年始の受付について', 'これは見本の記事です。\n\n12 月 29 日から 1 月 3 日まで、運営からの返事をお休みします。相談は、いつでも書けます。'),
  news(4, 'TOPIC', 30, '【見本】困ったときに使える制度を、分野ごとにまとめました', 'これは見本の記事です。\n\n住まい・仕事・介護の 3 つの分野で、よく使われる制度をまとめました。'),
]

// 団体の写真の代わりの絵(実在の写真は使わない)。番号で色と形を変える
export const photoPath = (id: string) => `${id}/${id}.jpg`
export const photoUrl = (id: string) => `/storage/v1/object/public/supporter-photos/${photoPath(id)}`
export function photoSvg(id: string): string {
  const n = Number(id.slice(-2)) || 1
  const [sky, hill, house, lit] = [['#CFE3F2', '#7FB2DC', '#14497F', '#FFD21F'], ['#E4EDF3', '#B5D4EE', '#062F5B', '#FFD21F'], ['#DDEBF7', '#0B7F72', '#14497F', '#FFFFFF']][n % 3]
  const x = 120 + (n % 4) * 36
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${sky}"/><circle cx="${400 - n * 12}" cy="130" r="34" fill="#fff" opacity=".8"/><path d="M0 340Q130 250 280 320T512 290V512H0Z" fill="${hill}"/><path d="M${x} 260L${x + 116} 176L${x + 232} 260Z" fill="${house}"/><rect x="${x + 18}" y="260" width="196" height="130" fill="#fff"/><rect x="${x + 44}" y="288" width="46" height="46" fill="${lit}"/><rect x="${x + 132}" y="288" width="50" height="102" fill="${house}"/><path d="M0 390H512V512H0Z" fill="${house}" opacity=".16"/></svg>`
}
