// 相談に合う支援団体の提案(#138、2026-11-19 定例)。どの団体を候補にし、どう並べるかの決まり(純粋関数)。
//   - 候補は掲載台帳の民間の団体(kind = ORGANIZATION)で、相談を受けていると調べが付いたもの(accepts_consultation = YES)
//     明日もsamasama に登録済み(claim 済み)の団体は、相談そのものが届いているので出さない
//   - 営利の会社(org_type = COMPANY)は、提案に入れるかを決めるまで出さない(弁護士会の相談センターは出す)
//   - 公的な窓口(自治体でない窓口 = よろず支援拠点・取引かけこみ寺・知財総合支援窓口・法テラスと directory-data#4 で足した窓口、
//     と地域の公的な窓口)も民間の団体と一緒に AI に見せ、AI が相談と見比べて選んだものだけを出す。AI が合わないと見た窓口で埋めない(#193)。
//     自治体でない窓口は種類ごとに 1 つ(相談者の都道府県のもの)をすべて AI に見せる(上位だけにすると、合う窓口が並びの都合で落ちる)
//   - 地域の公的な窓口(自治体の窓口と、都道府県などが地域ごとに置く窓口。#173): 個人・地域・会社の相談で、相談者の市区町村(政令市の区は市も)を
//     受け持つ窓口と、相談者の都道府県の窓口を AI に見せる。地域の相談には地域の活動を受け持つ種類だけ、会社の相談には事業者や団体の
//     運営の相談を受ける種類(商工会議所・商工会・市民活動の支援センター)だけ(localGovWindows.ts。#193)。
//     11/19 定例の「自治体は提案しない」は「市区町村まで分からない」が理由で、10/30 に市区町村まで聞くと合意済みだったので
//     2026-11-27 に岡本さんが見直した。地区ごとの窓口(地域包括支援センターなど)は、相談者の地区が分からないので出さない。
//     AI が使えないときは、相談に合うかを決まりでは見られないので出さない
//   - 並べ方(#193、2026-12-09 岡本さん): 民間の団体を先に置く。民間の団体で合うものが 3 つあるときは、地域の公的な窓口は 1 つまでで
//     民間の後ろ。民間が 3 つに足りないときは、AI が選んだ公的な窓口(地域の公的な窓口を含む)で 3 つまで埋める(pickSuggestions)
//   - 地域: 全国から選ぶ(2026-11-19 定例「範囲は全国で、優先の高いものから 3 つ」、#148)。同じ都道府県・全国の団体は手段を問わず、
//     ほかの都道府県の団体は遠隔(電話・オンライン・チャット・メール・フォーム)で相談を受けているものだけ(来所だけの遠い団体は行けないので出さない)
//   - 候補の並び: AI が選んだ指標との重なり・相談文と団体の要約の意味の近さ(埋め込み、#148)> 同じ大項目 > 電話・オンライン(加点)> 同じ都道府県
//     その上位を AI が相談の本文と見比べて、合うものを役立つ順に選ぶ。AI が使えないときはこの並びの上から 3 つ
//     (公的な窓口は、#193 より前から埋め草にしていた自治体でない 4 種類だけ。RULE_FALLBACK_PUBLIC_CATEGORIES)
//   - 全国の電話窓口(DV相談ナビ・189・110・119 など)は常には出さず、緊急と判定した個人の相談でだけ AI に候補として見せる
//     (どれが合うかは AI が相談と見比べて選ぶ。決まりの並びでは埋めない)。分野を問わない総合の電話相談(よりそいホットライン)は見せない
//     (つながりにくく、行き止まりに案内してしまう。2026-11-23 代表の要望で、119・110 とともにアプリの窓口から外した。#160)
//     110・119 は 2026-11-24 の代表の提案で候補に戻した(緊急の相談をどこにつないだかを見るため。#163)。
//     緊急通報(110・119)と分野の電話窓口は、それぞれ 1 つまで(pickSuggestions)
import { COMPANY_WINDOW_CATEGORIES, fitsAudience, referralAudience } from './referrals'
import { CITY_WIDE_WINDOW_CATEGORIES, LOCAL_GOV_WINDOW_LIMIT, localGovWindowDescription, localGovWindowType, localGovWindowTypes } from './localGovWindows'
import type { SubjectType } from './intake'

export const SUGGESTION_COUNT = 3
// 緊急通報(110・119)の種類。全国の電話窓口のうち、分野の電話窓口(DV相談ナビ・189 など)とは別に数える(#163)
export const EMERGENCY_CALL_CATEGORIES = ['POLICE_EMERGENCY_CALL', 'FIRE_AMBULANCE_EMERGENCY_CALL'] as const
// AI に見比べさせる民間の団体の数(多すぎると遅く、少なすぎると選ぶ余地がない)。公的な窓口は別に足す
export const AI_CANDIDATE_LIMIT = 12
// AI に選ばせる数(提案の数の 2 倍)。合うものを役立つ順に返させ、決まりで 3 つに組む(#193)。
// 3 つだけ返させると、地域の公的な窓口を 1 つまでにしたときに、民間の団体で 3 つになるのかが分からない
export const AI_PICK_LIMIT = SUGGESTION_COUNT * 2

// 自治体でない公的な窓口の種類。民間の団体と一緒に AI に見せる。だれの相談に出すかは referrals.ts(事業者だけ・個人と会社の両方)。
// 全国の電話窓口(取引かけこみ寺・知財総合支援窓口・外国人在留総合インフォメーションセンター)も、この種類なら緊急でない相談の窓口として扱う
export const NON_MUNICIPAL_PUBLIC_CATEGORIES = [...COMPANY_WINDOW_CATEGORIES, 'LEGAL_SUPPORT_OFFICE'] as const
// AI が使えないときに、決まりの並びで出してよい自治体でない公的な窓口(#193 より前から埋め草にしていた 4 種類)。
// directory-data#4 で足した窓口(事業承継・活性化協議会・サイバー被害・労働・在留の手続き)は受ける相談の分野が狭く、合うかを
// 大項目では見られないので、地域の公的な窓口と同じく AI が選んだときだけ出す(大項目でも絞らずに AI に見せる)
export const RULE_FALLBACK_PUBLIC_CATEGORIES = ['YOROZU_SUPPORT_CENTER', 'TRADE_DISPUTE_HOTLINE', 'IP_SUPPORT_HOTLINE', 'LEGAL_SUPPORT_OFFICE'] as const

// 自治体でない公的な窓口を AI に見せるときの説明。掲載台帳の行には団体の調べ(consult_summary)が無いので、名前だけでは
// 相談と見比べられない(#193。12-09 の確かめで、顧客情報の流出の相談に知財総合支援窓口が決まりの並びで足されていた)。
// 種類を足したら説明も足す(単体テストが NON_MUNICIPAL_PUBLIC_CATEGORIES のすべてに説明があるかを見る)
export const PUBLIC_WINDOW_DESCRIPTIONS: Readonly<Record<string, string>> = {
  YOROZU_SUPPORT_CENTER: 'よろず支援拠点。国が都道府県ごとに置く、中小企業・小規模事業者の経営の無料相談所(売上・資金繰り・事業承継・IT の活用など)',
  TRADE_DISPUTE_HOTLINE: '取引かけこみ寺。中小企業の取引の悩み(代金の支払いの遅れ・買いたたき・一方的な取引の条件など)の無料相談',
  IP_SUPPORT_HOTLINE: 'INPIT 知財総合支援窓口。中小企業などの特許・商標・デザイン・ブランドといった知的財産の悩みの無料相談',
  LEGAL_SUPPORT_OFFICE: '法テラス(日本司法支援センター)。法的なトラブルの解決に役立つ制度や相談窓口を無料で案内し、収入の少ない人には無料の法律相談や弁護士費用の立替えを行う',
  BUSINESS_SUCCESSION_SUPPORT_CENTER: '事業承継・引継ぎ支援センター。国が都道府県ごとに置く、中小企業の事業承継の無料相談所(後継者探し、親族・従業員への承継、第三者への事業の引継ぎ)',
  SME_REVITALIZATION_COUNCIL: '中小企業活性化協議会。国が都道府県ごとに置く、借入金の返済・資金繰り・収益力の改善・事業再生に悩む中小企業の相談窓口(予約制)',
  POLICE_CYBER_BUSINESS_WINDOW: '都道府県警察の法人専用のサイバー被害の相談・通報窓口(サイバー被害110番)。会社が受けた不正アクセス・ランサムウェア・情報漏えいなどの被害の相談と通報',
  IPA_CYBERSECURITY_BUSINESS_WINDOW: 'IPA(情報処理推進機構)の企業組織向けサイバーセキュリティ相談窓口。ウイルス感染・不正アクセス・情報漏えいなどの事故の初動対応について技術的な助言をする(連絡はメールだけ)',
  GENERAL_LABOR_CONSULTATION_CORNER: '総合労働相談コーナー(都道府県労働局)。解雇・雇止め・賃金・ハラスメントなど職場のトラブルの無料相談。働く人からも事業主からも受ける',
  IMMIGRATION_INFORMATION_HOTLINE: '外国人在留総合インフォメーションセンター(出入国在留管理庁)。在留資格や入管の手続きの問い合わせに多言語で答える電話窓口。外国人本人からも、外国人を雇う会社からも受ける',
}

export const CONSULT_CHANNELS = ['PHONE', 'ONLINE', 'EMAIL', 'FORM', 'CHAT', 'VISIT', 'OUTREACH'] as const
// 離れた所からでも相談できる手段(ほかの都道府県の団体を候補にする条件)
export const REMOTE_CHANNELS = ['PHONE', 'ONLINE', 'CHAT', 'EMAIL', 'FORM'] as const
export type ConsultChannel = (typeof CONSULT_CHANNELS)[number]

// 提案に入れるかを決めるまで出さない法人格(営利の会社。2026-11-19 の Issue #138 の論点)
const EXCLUDED_ORG_TYPES = new Set(['COMPANY'])

// 18歳未満の相談に出さない対象(高齢者・事業者・地域だけを対象にしている団体)
const ADULT_ONLY_TARGETS = new Set(['ELDERLY', 'BUSINESS', 'COMMUNITY'])

export type SuggestCandidate = {
  id: string
  kind: string
  categories: string[]
  name: string
  prefectureCode: string | null
  // 窓口がある自治体の団体コード(6 桁)。分からなければ null
  localGovCode?: string | null
  serviceScope: string
  serviceCodes: string[]
  acceptsConsultation: string
  claimStatus: string
  orgType: string | null
  indicators: string[]
  sdgsGoals: number[]
  targets: string[]
  subjects: string[]
  channels: string[]
  // 相談文と団体の要約の埋め込みの近さ(コサイン類似度)。意味の検索で引いていなければ null
  similarity?: number | null
}

export type SuggestCase = {
  subject: SubjectType
  regionCountry: string | null
  regionCode: string | null
  // 相談者の市区町村の団体コード(政令市の区なら区と市)。分からなければ空(#173)
  municipalityCodes?: string[]
  // 政令市の区(#173)。区役所の窓口は受け持ちを市として載せ、団体コードも空で、どの区かは名前にしか無いことが多いので、
  // ほかの区の窓口を出さない・自分の区の窓口を先にするために使う。name は「港北区」のように市の名前を除いた形
  wards?: { own: { code: string; name: string } | null; others: { code: string; name: string }[] }
  indicators: string[]
  isMinor: boolean
  // 緊急と判定した相談(全国の電話窓口を AI に見せる)
  urgent: boolean
}

export type RankedCandidate = { candidate: SuggestCandidate; score: number; tier: 'ORGANIZATION' | 'PUBLIC' | 'LOCAL_GOV' | 'HOTLINE' }

export type Suggestion = { id: string; rank: number; reason: string | null; method: 'AI' | 'RULE' }

// 指標の番号('1.2.1')の大項目(1)
export function goalOfIndicator(code: string): number | null {
  const head = Number.parseInt(code.split('.')[0] ?? '', 10)
  return Number.isInteger(head) && head >= 1 && head <= 17 ? head : null
}

export function goalsOf(indicators: readonly string[]): number[] {
  return [...new Set(indicators.map(goalOfIndicator).filter((g): g is number => g !== null))]
}

// 相談の地域で受けているか(全国・相談の都道府県)。掲載台帳は日本の団体だけなので、日本の外の相談には出さない
export function servesRegion(c: Pick<SuggestCandidate, 'serviceScope' | 'serviceCodes' | 'prefectureCode'>, k: Pick<SuggestCase, 'regionCountry' | 'regionCode'>): boolean {
  if ((k.regionCountry ?? 'JP') !== 'JP') return false
  if (c.serviceScope === 'NATIONWIDE') return true
  if (!k.regionCode) return false
  if (c.serviceScope === 'PREFECTURE') return c.serviceCodes.includes(k.regionCode) || c.prefectureCode === k.regionCode
  // 市区町村・地区の団体は都道府県で合わせる(電話などで近くの市区町村からも受けることが多い。
  // その地域の会員組織だけは、相談者の市区町村が分かれば servesMemberArea で市区町村まで見る)
  return c.prefectureCode === k.regionCode
}

// その地域の人や会員のための組織(弁護士会・商工会議所・社会福祉協議会・地域の労働組合・都道府県の産業支援機関など)。
// 電話で受けていても、ほかの都道府県の相談者の相談先にはならない(相談の例で、東京の会社の相談に仙台弁護士会が出た。#148)
const LOCAL_MEMBERSHIP_NAME = /(弁護士会|司法書士会|行政書士会|社会保険労務士会|税理士会|土地家屋調査士会|商工会議所|商工会|中小企業団体中央会|社会福祉協議会|社会福祉協会|労働組合|ユニオン|産業振興|産業支援|経営者協会|信用保証協会)/u
export function isLocalMembershipBody(c: Pick<SuggestCandidate, 'name' | 'orgType'>): boolean {
  return c.orgType === 'BAR_ASSOCIATION' || LOCAL_MEMBERSHIP_NAME.test(c.name.normalize('NFKC'))
}

// 受け取りに行く支援(フードバンク・子ども食堂)。電話で受けていても、ほかの都道府県の相談者には使えない
// (相談の例で、宮城の「食べるものがない」相談に新潟のフードバンクが出た)
const PHYSICAL_SERVICE_CATEGORIES = new Set(['FOOD_BANK', 'KODOMO_SHOKUDO'])
export function isPhysicalLocalService(c: Pick<SuggestCandidate, 'categories'>): boolean {
  return c.categories.some((cat) => PHYSICAL_SERVICE_CATEGORIES.has(cat))
}

// 団体名に入っている都道府県(「長崎県信用保証協会」「沖縄いのちの電話」など)。入っていなければ null。
// 「東京都」の中の「京都」を京都府と取り違えないよう、都府県の付いた名前を先に見て、消してから県名だけを見る
const PREFECTURE_NAMES: [string, string][] = [
  ['JP-01', '北海道'], ['JP-02', '青森'], ['JP-03', '岩手'], ['JP-04', '宮城'], ['JP-05', '秋田'], ['JP-06', '山形'], ['JP-07', '福島'],
  ['JP-08', '茨城'], ['JP-09', '栃木'], ['JP-10', '群馬'], ['JP-11', '埼玉'], ['JP-12', '千葉'], ['JP-13', '東京'], ['JP-14', '神奈川'],
  ['JP-15', '新潟'], ['JP-16', '富山'], ['JP-17', '石川'], ['JP-18', '福井'], ['JP-19', '山梨'], ['JP-20', '長野'], ['JP-21', '岐阜'],
  ['JP-22', '静岡'], ['JP-23', '愛知'], ['JP-24', '三重'], ['JP-25', '滋賀'], ['JP-26', '京都'], ['JP-27', '大阪'], ['JP-28', '兵庫'],
  ['JP-29', '奈良'], ['JP-30', '和歌山'], ['JP-31', '鳥取'], ['JP-32', '島根'], ['JP-33', '岡山'], ['JP-34', '広島'], ['JP-35', '山口'],
  ['JP-36', '徳島'], ['JP-37', '香川'], ['JP-38', '愛媛'], ['JP-39', '高知'], ['JP-40', '福岡'], ['JP-41', '佐賀'], ['JP-42', '長崎'],
  ['JP-43', '熊本'], ['JP-44', '大分'], ['JP-45', '宮崎'], ['JP-46', '鹿児島'], ['JP-47', '沖縄'],
]
const SUFFIXED = PREFECTURE_NAMES.map(([code, name]) => [code, name === '北海道' ? name : name === '東京' ? '東京都' : name === '京都' || name === '大阪' ? `${name}府` : `${name}県`] as const)
export function prefectureInName(name: string): string | null {
  let rest = name.normalize('NFKC')
  for (const [code, full] of SUFFIXED) if (rest.includes(full)) return code
  rest = rest.replace(/東京/gu, '')
  for (const [code, bare] of PREFECTURE_NAMES) if (bare !== '東京' && rest.includes(bare)) return code
  return name.includes('東京') ? 'JP-13' : null
}

// 相談者が連絡して相談できるか: 相談の地域で受けている団体か、ほかの都道府県でも遠隔の手段で相談を受けている団体
// (ほかの都道府県の地域の会員組織と、受け取りに行く支援は除く)。
// 掲載台帳は日本の団体だけなので、日本の外の相談には出さない
export function reachable(c: Pick<SuggestCandidate, 'serviceScope' | 'serviceCodes' | 'prefectureCode' | 'channels' | 'name' | 'orgType' | 'categories'>, k: Pick<SuggestCase, 'regionCountry' | 'regionCode'>): boolean {
  if ((k.regionCountry ?? 'JP') !== 'JP') return false
  // 団体名に相談者と違う都道府県の名前が入っている団体は、その県の人のための団体として出さない
  // (全国の調査の確かめで、京都の会社の相談に愛知県・長崎県の信用保証協会、東京の相談に長崎の犯罪被害者支援センターが出た。
  //  データの対応地域が「全国」になっていても同じに扱う。2026-11-20)
  const named = prefectureInName(c.name)
  if (named && named !== k.regionCode) return false
  if (servesRegion(c, k)) return true
  if (isLocalMembershipBody(c) || isPhysicalLocalService(c)) return false
  return c.channels.some((ch) => (REMOTE_CHANNELS as readonly string[]).includes(ch))
}

// だれの相談を受けるか。調べで分かっていればそれに従い、分からなければ対象者から推す。
// 地域(町内会・自治体の課など)の相談は、地域の相談を受ける団体に加えて、個人の相談を受ける団体も候補にする
// (子ども食堂の立ち上げや見守りの相談は、個人やグループの相談として受けている団体が多い。#148)
export function fitsSubject(c: Pick<SuggestCandidate, 'subjects' | 'targets'>, subject: SubjectType): boolean {
  if (subject === 'NATION') return false
  const onlyBusiness = c.targets.length > 0 && c.targets.every((t) => t === 'BUSINESS')
  if (c.subjects.length > 0) {
    if (subject === 'COMMUNITY') return c.subjects.includes('COMMUNITY') || c.subjects.includes('PERSON')
    return c.subjects.includes(subject)
  }
  if (subject === 'PERSON') return !onlyBusiness
  if (subject === 'COMPANY') return c.targets.includes('BUSINESS')
  return c.targets.includes('COMMUNITY') || !onlyBusiness
}

export function fitsAge(c: Pick<SuggestCandidate, 'targets'>, isMinor: boolean): boolean {
  if (!isMinor || c.targets.length === 0) return true
  return !c.targets.every((t) => ADULT_ONLY_TARGETS.has(t))
}

// その地域の会員組織(isLocalMembershipBody: 商工会議所・社会福祉協議会など)で市区町村を受け持つものは、
// 相談者の市区町村が分かれば、その市区町村(政令市の区は市も)を受け持つものだけを候補にする(#193)。
// ほかの市区町村の会員組織は相談先にならない(12-11 の試験で、高山の会社の相談に大垣商工会議所が出た)。
// 市区町村が分からない・団体の受け持ちの市区町村が分からないときは、今までどおり都道府県で合わせる(servesRegion)
export function servesMemberArea(
  c: Pick<SuggestCandidate, 'name' | 'orgType' | 'serviceScope' | 'serviceCodes' | 'prefectureCode' | 'localGovCode'>,
  k: Pick<SuggestCase, 'regionCountry' | 'regionCode' | 'municipalityCodes' | 'wards'>,
): boolean {
  if (c.serviceScope !== 'MUNICIPALITY' || !isLocalMembershipBody(c)) return true
  if ((k.municipalityCodes ?? []).length === 0) return true
  if (!c.serviceCodes.some((code) => /^\d{6}$/.test(code)) && !c.localGovCode) return true
  return servesHome(c, k)
}

// 民間の団体として候補にできるか
export function isOrganizationCandidate(c: SuggestCandidate, k: SuggestCase): boolean {
  return c.kind === 'ORGANIZATION'
    && c.acceptsConsultation === 'YES'
    && c.claimStatus !== 'CLAIMED'
    && !EXCLUDED_ORG_TYPES.has(c.orgType ?? '')
    && reachable(c, k)
    && servesMemberArea(c, k)
    && fitsSubject(c, k.subject)
    && fitsAge(c, k.isMinor)
}

function hasCategory(c: Pick<SuggestCandidate, 'categories'>, list: readonly string[]): boolean {
  return c.categories.some((cat) => list.includes(cat))
}

// 自治体でない公的な窓口として AI に見せるか(自治体の窓口は使わない)。その相談の主体に出せる種類で、全国か相談者の都道府県のもの。
// 全国の電話窓口は、自治体でない窓口の種類(取引かけこみ寺・知財総合支援窓口・外国人在留総合インフォメーションセンター)だけ。
// 緊急の電話窓口(110・119・DV相談ナビなど)の決まり(isUrgentHotline)とは混ぜない
export function isPublicFallback(c: SuggestCandidate, k: SuggestCase): boolean {
  if (c.kind !== 'PUBLIC_WINDOW' && c.kind !== 'NATIONAL_HOTLINE') return false
  if (!hasCategory(c, NON_MUNICIPAL_PUBLIC_CATEGORIES)) return false
  return fitsAudience(c.categories, referralAudience(k.subject)) && servesRegion(c, k)
}

// AI が使えないときに決まりの並びで出してよい公的な窓口か(RULE_FALLBACK_PUBLIC_CATEGORIES)
export function isRuleFallbackPublic(c: Pick<SuggestCandidate, 'categories'>): boolean {
  return hasCategory(c, RULE_FALLBACK_PUBLIC_CATEGORIES)
}

// 自治体でない公的な窓口の種類(行に種類が 2 つあれば、一覧で先のもの)。種類ごとに 1 つにするために使う
export function publicWindowType(c: Pick<SuggestCandidate, 'categories'>): string | null {
  return NON_MUNICIPAL_PUBLIC_CATEGORIES.find((cat) => c.categories.includes(cat)) ?? null
}

// 地域の公的な窓口が相談者の住む所を受け持っているか(#173)。市区町村の窓口は相談者の市区町村(政令市の区は市も)、
// 都道府県の窓口は相談者の都道府県。地区ごとの窓口は、相談者の地区が分からないので受け持ちとみなさない。
// 政令市のほかの区にある窓口は出さない(受け持ちが市として載っていても、区役所の窓口は区の人のため。
// 横浜市港北区の人に旭区のこども家庭支援課が出た。市そのものを選んだ人には、どの区の窓口も出さない)。
// 市の全体を受け持つ種類の窓口は、ほかの区に建っていても出す(wardOfWindow。#193)。
// 市区町村の窓口は、受け持ちの市区町村(service_codes)だけで見て、建物のある市区町村では見ない(2026-12-30。村役場がほかの市にある
// 村の福祉事務所や、近くの町村だけを受け持つ県の事務所が、建物のある市の人に出ていた)
export function servesHome(c: Pick<SuggestCandidate, 'serviceScope' | 'serviceCodes' | 'prefectureCode' | 'localGovCode' | 'name'> & Partial<Pick<SuggestCandidate, 'categories'>>, k: Pick<SuggestCase, 'regionCountry' | 'regionCode' | 'municipalityCodes' | 'wards'>): boolean {
  if ((k.regionCountry ?? 'JP') !== 'JP' || !k.regionCode) return false
  if (c.serviceScope === 'PREFECTURE') return c.prefectureCode === k.regionCode || c.serviceCodes.includes(k.regionCode)
  if (c.serviceScope !== 'MUNICIPALITY') return false
  if (wardOfWindow(c, k) === 'OTHER') return false
  const served = servedMunicipalities(c)
  return (k.municipalityCodes ?? []).some((code) => served.includes(code))
}

// 窓口が受け持つ市区町村(政令市の区を含む)の団体コード。受け持ちの調べが無い行だけは、建物のある市区町村を受け持ちとみなす
function servedMunicipalities(c: Pick<SuggestCandidate, 'serviceCodes' | 'localGovCode'>): string[] {
  const codes = c.serviceCodes.filter((code) => /^\d{6}$/.test(code))
  return codes.length > 0 ? codes : c.localGovCode ? [c.localGovCode] : []
}

// 窓口が政令市のどの区のものか: 相談者の区(OWN)・ほかの区(OTHER)・区を問わない(null)。
// 受け持ちに区が書いてあればそれで決め(建物がほかの区にあっても、受け持ちの区の窓口)、無ければ名前に入っている区の名前、
// それも無ければ建物のある区で見る。「港南区」と「南区」のように一方が他方を含むので、長い名前から先に当てる
// (正規表現は同じ位置では先に書いた候補を取る)。
// 名前に区の名前が無く、市の全体を受け持つ種類(CITY_WIDE_WINDOW_CATEGORIES)なら、ほかの区に建っていても区を問わない窓口とする。
// 団体コードは建物のある区で、受け持ちではない(青葉区にある仙台市の社会福祉協議会が、太白区の人に出なかった。#193)
export function wardOfWindow(c: Pick<SuggestCandidate, 'localGovCode' | 'name'> & Partial<Pick<SuggestCandidate, 'categories' | 'serviceCodes'>>, k: Pick<SuggestCase, 'wards'>): 'OWN' | 'OTHER' | null {
  const own = k.wards?.own ?? null
  const others = k.wards?.others ?? []
  const named = servedWard(c, k) ?? wardInName(c, k)
  if (named) return named
  if (own && c.localGovCode === own.code) return 'OWN'
  if (!c.localGovCode || !others.some((w) => w.code === c.localGovCode)) return null
  return (c.categories ?? []).some((cat) => CITY_WIDE_WINDOW_CATEGORIES.has(cat)) ? null : 'OTHER'
}

// 窓口の受け持ち(service_codes)に書いてある区だけで見たとき、相談者の区(OWN)・ほかの区だけ(OTHER)・区の書いていない窓口(null)
function servedWard(c: Partial<Pick<SuggestCandidate, 'serviceCodes'>>, k: Pick<SuggestCase, 'wards'>): 'OWN' | 'OTHER' | null {
  const served = c.serviceCodes ?? []
  if (k.wards?.own && served.includes(k.wards.own.code)) return 'OWN'
  return (k.wards?.others ?? []).some((w) => served.includes(w.code)) ? 'OTHER' : null
}

// 窓口の名前に入っている区の名前だけで見たとき、相談者の区(OWN)・ほかの区(OTHER)・区の名前が無い(null)
function wardInName(c: Pick<SuggestCandidate, 'name'>, k: Pick<SuggestCase, 'wards'>): 'OWN' | 'OTHER' | null {
  const own = k.wards?.own ?? null
  const others = k.wards?.others ?? []
  const all = [...(own ? [own] : []), ...others].map((w) => w.name).filter((n) => n.length > 0)
  if (all.length === 0) return null
  const escaped = [...new Set(all)].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const found = new Set(c.name.normalize('NFKC').match(new RegExp(escaped.join('|'), 'gu')) ?? [])
  if (own && found.has(own.name)) return 'OWN'
  return found.size > 0 ? 'OTHER' : null
}

// AI に見せる地域の公的な窓口か(#173・#193)。種類が一覧にあり、その相談の主体に説明があるもの(localGovWindows.ts。
// 地域の相談には地域の活動を受け持つ種類だけで、本人の危機の窓口は出さない。会社の相談には商工会議所・商工会・市民活動の支援センターだけ。
// 国の相談には出さない)。自治体でない窓口(よろず支援拠点・法テラスなど)は一覧に無い
export function isLocalGovWindow(c: SuggestCandidate, k: SuggestCase): boolean {
  return c.kind === 'PUBLIC_WINDOW'
    && localGovWindowType(c.categories, k.subject) !== null
    && servesHome(c, k)
}

// 政令市で、ほかの区に建っているが市に 1 つだけの窓口(#193)。区ごとに置く種類でも、市に 1 つしか無ければ市の全体の窓口とみなす
// (仙台市児童相談所は青葉区にあり、ほかの 4 区の人に出なかった)。受け持ちに区が書いてある窓口は、1 つだけでもその区のもの。2 つ以上あれば、どれが相談者の区を受け持つか分からないので出さない
export function soleCityWindowIds(candidates: readonly SuggestCandidate[], k: SuggestCase): Set<string> {
  const wards = [...(k.wards?.own ? [k.wards.own] : []), ...(k.wards?.others ?? [])].map((w) => w.code)
  if (wards.length === 0 || (k.regionCountry ?? 'JP') !== 'JP') return new Set()
  const codes = new Set([...(k.municipalityCodes ?? []), ...wards])
  const inCity = [...new Map(candidates.map((c) => [c.id, c])).values()].filter((c) => c.kind === 'PUBLIC_WINDOW' && c.serviceScope === 'MUNICIPALITY'
    && servedMunicipalities(c).some((code) => codes.has(code)))
  const byType = new Map<string, SuggestCandidate[]>()
  for (const c of inCity) for (const t of localGovWindowTypes(c.categories, k.subject)) byType.set(t, [...(byType.get(t) ?? []), c])
  return new Set([...byType.values()].filter((list) => list.length === 1 && servedWard(list[0], k) === null && wardInName(list[0], k) === null).map((list) => list[0].id))
}

// 名前から、市区町村の一部だけを受け持つ窓口らしいもの(支所・出張所・分室など)。地区の窓口と確かめられた行は受け持ちが
// 地区(DISTRICT)になっていて候補に入らない。ここは、確かめられず市区町村の窓口として残っている行を後ろにするだけに使う
const BRANCH_NAME = /(支所|出張所|分室|分庁舎|行政センター|サテライト|ブランチ|サブセンター|地区|圏域)/u
export function looksLikeBranch(name: string): boolean {
  return BRANCH_NAME.test(name.normalize('NFKC'))
}

// 児童相談所は、市か都道府県の中の決まった地域だけを受け持つ。台帳には都道府県の児童相談所の受け持ちの市区町村が無く、
// 県内に 2 つ以上あると、どれが相談者の地域のものか分からない(前は名前の順の 1 つが出て、市区町村の 83% で受け持ち外かもしれなかった)。
// 相談者の受け持ちと決められる児童相談所の id だけを返す:
//   - 相談者の区を受け持ちに書いてあるもの。無ければ、相談者の市が置く児童相談所が 1 つだけのときのそれ
//   - 相談者の市が児童相談所を置いていなければ、都道府県のものが 1 つだけのときのそれ
//   - 市区町村が分からないとき・2 つ以上あって決められないときは空。代わりに全国の番号を出す(CHILD_GUIDANCE_HOTLINE_CATEGORY)
export const CHILD_GUIDANCE_CATEGORY = 'CHILD_GUIDANCE_CENTER'
export function knownChildGuidanceIds(candidates: readonly SuggestCandidate[], k: Pick<SuggestCase, 'regionCode' | 'municipalityCodes' | 'wards'>): Set<string> {
  const codes = k.municipalityCodes ?? []
  if (codes.length === 0 || !k.regionCode) return new Set()
  const region = k.regionCode
  const centers = [...new Map(candidates.map((c) => [c.id, c])).values()].filter((c) => c.kind === 'PUBLIC_WINDOW' && c.categories.includes(CHILD_GUIDANCE_CATEGORY))
  const wards = [...(k.wards?.own ? [k.wards.own] : []), ...(k.wards?.others ?? [])].map((w) => w.code)
  const inCity = centers.filter((c) => c.serviceScope === 'MUNICIPALITY' && servedMunicipalities(c).some((code) => codes.includes(code) || wards.includes(code)))
  const inWard = inCity.filter((c) => servedWard(c, k) === 'OWN')
  const found = inWard.length > 0 ? inWard
    : inCity.length > 0 ? inCity
      : centers.filter((c) => c.serviceScope === 'PREFECTURE' && (c.prefectureCode === region || c.serviceCodes.includes(region)))
  return new Set(found.length === 1 && servedWard(found[0], k) !== 'OTHER' ? [found[0].id] : [])
}

// 女性・DV の都道府県の窓口。女性相談支援センターは都道府県ごとに置かれて全域を受け持つが、県民局・振興局などの事務所が兼ねる
// 配偶者暴力相談支援センターは決まった地域だけを受け持ち、台帳にはその地域が無い(名前の順で、受け持ち外の事務所が先に出た)。
// 女性相談支援センターがあれば、その 1 つだけを都道府県の女性・DV の窓口にする。支所より本体を、2 つ以上あれば「中央」を先に見る
const WOMEN_SUPPORT_CATEGORY = 'WOMEN_SUPPORT_CENTER'
const WOMEN_CATEGORIES: ReadonlySet<string> = new Set([WOMEN_SUPPORT_CATEGORY, 'SPOUSAL_VIOLENCE_CENTER', 'WOMEN_DV_MUNICIPAL_WINDOW'])
type PrefectureWindow = Pick<SuggestCandidate, 'id' | 'name' | 'categories' | 'serviceScope' | 'prefectureCode'>
export function prefectureWomenCenterId(candidates: readonly PrefectureWindow[], k: Pick<SuggestCase, 'regionCode'>): string | null {
  const rank = (c: PrefectureWindow) => (looksLikeBranch(c.name) ? 2 : c.name.includes('中央') ? 0 : 1)
  const centers = candidates.filter((c) => c.serviceScope === 'PREFECTURE' && c.prefectureCode === k.regionCode && c.categories.includes(WOMEN_SUPPORT_CATEGORY))
  return [...centers].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ja'))[0]?.id ?? null
}

// 児童相談所の全国の番号(児童相談所相談専用ダイヤル)。かけた人の住む地域を聞き、受け持ちの児童相談所につなぐ。
// 特定の児童相談所を出せない個人の相談で、地域の公的な窓口の 1 つとして AI に見せる。虐待の通告の「189」とは別で、
// 「189」は今までどおり緊急と判定した相談の全国の電話窓口として見せる(isUrgentHotline)
export const CHILD_GUIDANCE_HOTLINE_CATEGORY = 'CHILD_GUIDANCE_HOTLINE'
const CHILD_GUIDANCE_HOTLINE_DESCRIPTION = '児童相談所相談専用ダイヤル。子どもの養育・発達・非行など、子どもの福祉の相談。かけた人の住む地域の児童相談所につながる'

// 地域の公的な窓口を種類ごとに 1 つにし、相談者の近くのものを残す(政令市の区の窓口 > 市区町村の窓口 > 都道府県の窓口)。
// 近さが同じなら、市区町村の全体を受け持つものを、支所などの一部だけのものより先にする(localWindowOrder)。
// 種類ごとに 1 つにすれば数は種類の数までなので、すべて AI に見せる(以前は 20 で切っていて、個人の相談で種類が 30 ほどある
// 福岡市・東京都では都道府県の窓口が名前の順で落ちていた。#193)。
// 行に種類が 2 つ以上あれば最初の種類で数えるが、ほかの残した窓口のどれにも無い種類を持つ行は落とさない。小さな町村では
// 1 つの課が防災・地域づくり・交通を兼ね、最初の種類が同じ別の課に隠れて、その町の交通の窓口が無くなる(#193)
export function pickLocalGovWindows(windows: readonly RankedCandidate[], k: Pick<SuggestCase, 'subject' | 'municipalityCodes' | 'wards'>): RankedCandidate[] {
  const sorted = [...windows].sort((a, b) => localWindowOrder(a.candidate, b.candidate, k))
  const seen = new Set<string>()
  const kept = new Set<RankedCandidate>()
  for (const r of sorted) {
    const type = localGovWindowType(r.candidate.categories, k.subject) ?? ''
    if (seen.has(type)) continue
    seen.add(type)
    kept.add(r)
  }
  const typesOf = (r: RankedCandidate) => localGovWindowTypes(r.candidate.categories, k.subject)
  const covered = new Set([...kept].flatMap(typesOf))
  for (const r of sorted) {
    if (kept.has(r) || typesOf(r).every((t) => covered.has(t))) continue
    kept.add(r)
    for (const t of typesOf(r)) covered.add(t)
  }
  return sorted.filter((r) => kept.has(r))
}

// 地域の公的な窓口の並び: 自分の区の窓口 > 市区町村の窓口 > 都道府県の窓口 > 全国の番号。同じなら、全体を受け持つもの(支所などでないもの)、
// 相談者の市区町村だけを受け持つもの(市の窓口を、都道府県の出先や共同設置の窓口より先に)、相談者の市区町村にあるもの、名前の順。建物の場所は、受け持ちの同じ窓口が並んだときの順番にだけ使う
// (都道府県の窓口が相談者の区に建っていても、市の窓口より先にしない)
export function localWindowOrder(a: LocalWindowFields, b: LocalWindowFields, k: Pick<SuggestCase, 'municipalityCodes' | 'wards'>): number {
  const own = k.municipalityCodes?.[0] ?? null
  const closeness = (c: LocalWindowFields) => (c.serviceScope === 'MUNICIPALITY' ? (wardOfWindow(c, k) === 'OWN' ? 0 : 1) : c.serviceScope === 'PREFECTURE' ? 2 : 3)
  const branch = (c: LocalWindowFields) => (looksLikeBranch(c.name) ? 1 : 0)
  const shared = (c: LocalWindowFields) => (c.serviceScope === 'MUNICIPALITY' && c.serviceCodes.length > 1 ? 1 : 0)
  const near = (c: LocalWindowFields) => (own && c.localGovCode === own ? 0 : 1)
  return closeness(a) - closeness(b) || branch(a) - branch(b) || shared(a) - shared(b) || near(a) - near(b) || a.name.localeCompare(b.name, 'ja')
}
type LocalWindowFields = Pick<SuggestCandidate, 'name' | 'serviceScope' | 'serviceCodes' | 'localGovCode' | 'categories'>

// 自治体でない公的な窓口を種類ごとに 1 つにする。相談者の都道府県の窓口を全国の窓口より先に、同じなら点数の高いもの(#193)。
// 並びは点数の順(AI が使えないときの決まりの並びに使う)
export function pickPublicWindows(windows: readonly RankedCandidate[], k: Pick<SuggestCase, 'regionCode'>): RankedCandidate[] {
  const local = (c: SuggestCandidate) => (c.serviceScope !== 'NATIONWIDE' && k.regionCode && (c.prefectureCode === k.regionCode || c.serviceCodes.includes(k.regionCode)) ? 0 : 1)
  const sorted = [...windows].sort((a, b) => local(a.candidate) - local(b.candidate) || b.score - a.score || a.candidate.name.localeCompare(b.candidate.name, 'ja'))
  const seen = new Set<string>()
  const result: RankedCandidate[] = []
  for (const r of sorted) {
    const type = publicWindowType(r.candidate) ?? r.candidate.id
    if (seen.has(type)) continue
    seen.add(type)
    result.push(r)
  }
  return result.sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name, 'ja'))
}

// 緊急の相談でも AI に見せない全国の電話窓口の種類(総合の電話相談 = よりそいホットライン。#160)
const EXCLUDED_HOTLINE_CATEGORIES = new Set(['GENERAL_CONSULTATION_HOTLINE'])

// 緊急と判定した個人の相談で、AI に見せる全国の電話窓口か(総合の電話相談と、自治体でない公的な窓口の種類の電話窓口 =
// 取引かけこみ寺・知財総合支援窓口・外国人在留総合インフォメーションセンターは除く。後者は緊急でない相談の窓口として isPublicFallback で扱う。
// 児童相談所相談専用ダイヤルも、緊急でない相談の番号なので除く)
export function isUrgentHotline(c: SuggestCandidate, k: SuggestCase): boolean {
  return k.urgent && k.subject === 'PERSON' && c.kind === 'NATIONAL_HOTLINE'
    && !c.categories.some((cat) => EXCLUDED_HOTLINE_CATEGORIES.has(cat))
    && !hasCategory(c, [...NON_MUNICIPAL_PUBLIC_CATEGORIES, CHILD_GUIDANCE_HOTLINE_CATEGORY])
    && fitsAudience(c.categories, referralAudience(k.subject)) && servesRegion(c, k)
}

// 意味の近さがこれ以上なら、指標が重ならなくても候補にする。相談の例 30 件(text-embedding-3-small)で、合う団体は 0.33〜0.50、
// 合わない団体はおおむね 0.30 未満だった(重なりはあるので、最後は AI が相談と見比べて選ぶ)。モデルを替えたら測り直す
// (2026-12-10 に埋め込みを Workers AI の bge-m3 に替えた(#198 の 5)。この値と重みは bge-m3 ではまだ測っていない。#198 の 6 の試験で測り直す)
export const SEMANTIC_MIN = 0.3
// 意味の近さの点数の重み(近さ 0.30 で 3 点、0.50 で 3 + 0.2 × 40 = 11 点。指標 1 つの重なり 10 点と同じくらい)
const SEMANTIC_WEIGHT = 40
// ほかの都道府県の団体を後ろにする減点(指標 1 つの重なりより少し小さく、合い方の差が大きければ前に出られる)
const FAR_PENALTY = 8

// 意味の近さの点数(SEMANTIC_MIN 未満は 0)
export function semanticScore(similarity: number | null | undefined): number {
  if (typeof similarity !== 'number' || !Number.isFinite(similarity) || similarity < SEMANTIC_MIN) return 0
  return 3 + Math.round((similarity - SEMANTIC_MIN) * SEMANTIC_WEIGHT)
}

// 相談との近さの点数。指標も大項目も重ならず、意味も遠ければ 0(候補にしない)
export function relevanceScore(c: Pick<SuggestCandidate, 'indicators' | 'sdgsGoals' | 'channels' | 'serviceScope' | 'serviceCodes' | 'prefectureCode' | 'similarity'>, k: Pick<SuggestCase, 'indicators' | 'regionCode'>): number {
  const indicatorHits = k.indicators.filter((code) => c.indicators.includes(code)).length
  const caseGoals = goalsOf(k.indicators)
  const candidateGoals = new Set([...c.sdgsGoals, ...goalsOf(c.indicators)])
  const goalHit = caseGoals.some((g) => candidateGoals.has(g))
  const semantic = semanticScore(c.similarity)
  if (indicatorHits === 0 && !goalHit && semantic === 0) return 0
  let score = indicatorHits * 10 + (goalHit ? 3 : 0) + semantic
  // 電話・オンラインで受けている団体はつながりやすい(定例の決定で加点)
  if (c.channels.includes('PHONE')) score += 2
  if (c.channels.includes('ONLINE')) score += 2
  // 同じ都道府県で受けている団体を、全国の団体やほかの都道府県の団体より少しだけ前に
  if (c.serviceScope !== 'NATIONWIDE' && k.regionCode && c.prefectureCode === k.regionCode) score += 1
  // ほかの都道府県の団体(遠隔で受けているので候補には入る)は、同じ都道府県・全国の団体より後ろに。
  // 地元の団体を先に出すため(相談の例で、地元の弁護士会より遠くの弁護士会が先に出た。#148)
  if (!servesRegion(c, { regionCountry: 'JP', regionCode: k.regionCode })) score = Math.max(1, score - FAR_PENALTY)
  return score
}

// 同じ団体かを名前で見るための鍵(法人格・空白・全角半角の違いを除く)。出典が違うと同じ団体が別の行になることがある。
// 支援団体の登録で掲載台帳の行を探すときも同じ鍵を使う(#140)。DB の directory_entries.name_key(migrations/v2_17)も同じ作りにしてある
export const LEGAL_FORM_NAMES = ['特定非営利活動法人', '認定特定非営利活動法人', '認定NPO法人', 'NPO法人', '一般社団法人', '公益社団法人', '一般財団法人', '公益財団法人', '社会福祉法人', '社会福祉協議会法人'] as const
const LEGAL_FORMS = new RegExp(`(${LEGAL_FORM_NAMES.join('|')})`, 'gu')
export function nameKey(name: string): string {
  return name.normalize('NFKC').replace(LEGAL_FORMS, '').replace(/[\s・()（）「」『』]/gu, '').toLowerCase()
}

// 候補を決まりで絞って並べる。民間の団体を先に、公的な窓口(種類ごとに 1 つ)を後ろに足す。同じ名前の団体・電話窓口は 1 つにする。
// 公的な窓口は、同じ名前でも種類が違えば残す(番号と出典のページが種類ごとに違うことがあるので、行を分けたまま AI に見せる)。
// 前は名前の順で先に来た 1 行だけにして、課の持つほかの種類の窓口が無くなっていた。同じ名前が画面に並ばないようにするのは pickSuggestions
export function rankCandidates(candidates: readonly SuggestCandidate[], k: SuggestCase): RankedCandidate[] {
  const seen = new Set<string>()
  const scored: RankedCandidate[] = []
  const soleInCity = soleCityWindowIds(candidates, k)
  // 受け持ちの児童相談所を決められなければ、児童相談所の種類を外し、全国の番号を出す
  const childGuidance = knownChildGuidanceIds(candidates, k)
  const womenCenter = prefectureWomenCenterId(candidates, k)
  const offersChildHotline = k.subject === 'PERSON' && (k.regionCountry ?? 'JP') === 'JP' && Boolean(k.regionCode) && childGuidance.size === 0
  for (const original of candidates) {
    if (seen.has(original.id)) continue
    seen.add(original.id)
    // 相談者に出せない種類を外す(ほかの種類を兼ねる窓口は、その種類で残る)
    const hidden = (cat: string) => (cat === CHILD_GUIDANCE_CATEGORY && !childGuidance.has(original.id))
      || (WOMEN_CATEGORIES.has(cat) && womenCenter !== null && original.serviceScope === 'PREFECTURE' && original.id !== womenCenter)
    const c = original.categories.some(hidden) ? { ...original, categories: original.categories.filter((cat) => !hidden(cat)) } : original
    const childHotline = offersChildHotline && c.kind === 'NATIONAL_HOTLINE' && c.categories.includes(CHILD_GUIDANCE_HOTLINE_CATEGORY)
    const localGov = childHotline || isLocalGovWindow(c, k) || ((soleInCity.has(c.id) || childGuidance.has(c.id)) && localGovWindowType(c.categories, k.subject) !== null)
    const tier = isOrganizationCandidate(c, k) ? 'ORGANIZATION' : isPublicFallback(c, k) ? 'PUBLIC' : localGov ? 'LOCAL_GOV' : isUrgentHotline(c, k) ? 'HOTLINE' : null
    if (!tier) continue
    const score = relevanceScore(c, k)
    // 決まりの並びで埋めてよい公的な窓口は、相談の大項目と合うものだけ(命にかかわる相談に法テラスを出さない)。
    // ただし会社の相談の窓口は、指標が付かなくても出す(経営の相談はどれも受けるため)。
    // 緊急の電話窓口・地域の公的な窓口・AI が選んだときだけ出す公的な窓口は大項目で絞らず(窓口には指標が付いていない)、AI が相談と見比べて選ぶ
    const companyWindow = tier === 'PUBLIC' && k.subject === 'COMPANY' && hasCategory(c, COMPANY_WINDOW_CATEGORIES)
    const aiOnlyPublic = tier === 'PUBLIC' && !isRuleFallbackPublic(c)
    if (score === 0 && !companyWindow && !aiOnlyPublic && tier !== 'HOTLINE' && tier !== 'LOCAL_GOV') continue
    scored.push({ candidate: c, score, tier })
  }
  const order = (r: RankedCandidate) => (r.tier === 'ORGANIZATION' ? 0 : r.tier === 'PUBLIC' ? 1 : r.tier === 'LOCAL_GOV' ? 2 : 3)
  scored.sort((a, b) => order(a) - order(b) || b.score - a.score || a.candidate.name.localeCompare(b.candidate.name, 'ja'))
  const names = new Set<string>()
  const ranked = scored.filter((r) => {
    if (r.tier === 'PUBLIC' || r.tier === 'LOCAL_GOV') return true
    const key = nameKey(r.candidate.name)
    if (names.has(key)) return false
    names.add(key)
    return true
  })
  const organizations = ranked.filter((r) => r.tier === 'ORGANIZATION')
  const publics = pickPublicWindows(ranked.filter((r) => r.tier === 'PUBLIC'), k)
  const hotlines = ranked.filter((r) => r.tier === 'HOTLINE')
  const localGovs = pickLocalGovWindows(ranked.filter((r) => r.tier === 'LOCAL_GOV'), k)
  // 公的な窓口は民間の数にかかわらず後ろに残し、民間の団体と一緒に AI に見せる(京都の会社の資金繰りで 0 件になった。#193)。
  // 自治体でない窓口は上位 3 つで切らず、種類ごとに 1 つをすべて残す(会社の相談の窓口は 9 種類あり、上位 3 つだと
  // 電話の手段が付いた労働局などが先に来て、相談に合う窓口が AI に見せる前に落ちる。#193)
  return [...organizations, ...publics, ...localGovs, ...hotlines]
}

// AI に見せる候補: 民間の団体の上位(AI_CANDIDATE_LIMIT まで)と、公的な窓口(自治体でない窓口・地域の公的な窓口は種類ごとに 1 つ)・
// 緊急の電話窓口のすべて。公的な窓口も AI が相談と見比べ、AI が選んだものだけを出す(#193。公的な窓口だけのときも AI を呼ぶ)
export function candidatesForAi(ranked: readonly RankedCandidate[]): RankedCandidate[] {
  return [
    ...ranked.filter((r) => r.tier === 'ORGANIZATION').slice(0, AI_CANDIDATE_LIMIT),
    ...ranked.filter((r) => r.tier === 'PUBLIC'),
    ...ranked.filter((r) => r.tier === 'LOCAL_GOV'),
    ...ranked.filter((r) => r.tier === 'HOTLINE'),
  ]
}

// AI に見せる候補の地域の書き方。公的な窓口は「…の公的な窓口」と書き、民間の団体と見分けられるようにする(プロンプトがこの書き方を使う)。
// 自治体でない全国の電話窓口(外国人在留総合インフォメーションセンターなど)は「全国の公的な窓口」で、緊急の「全国の電話窓口」とは分ける
export function aiAreaLabel(r: RankedCandidate, regionCode: string | null): string {
  if (r.tier === 'HOTLINE') return '全国の電話窓口'
  if (r.tier === 'LOCAL_GOV' && r.candidate.serviceScope !== 'NATIONWIDE') return r.candidate.serviceScope === 'MUNICIPALITY' ? '相談者の市区町村の公的な窓口' : '相談者の都道府県の公的な窓口'
  if (r.tier === 'LOCAL_GOV') return '全国の公的な窓口'
  if (r.tier === 'PUBLIC') return r.candidate.serviceScope === 'NATIONWIDE' ? '全国の公的な窓口' : '相談者の都道府県の公的な窓口'
  if (r.candidate.serviceScope === 'NATIONWIDE') return '全国'
  if (regionCode && (r.candidate.prefectureCode === regionCode || r.candidate.serviceCodes.includes(regionCode))) return '相談と同じ都道府県'
  return 'ほかの都道府県(電話やオンラインなどで相談できる)'
}

// 公的な窓口を AI に見せるときの説明(窓口には団体の調べ = consult_summary が無い)。民間の団体と全国の電話窓口は null
export function publicWindowDescription(r: RankedCandidate, subject: SubjectType): string | null {
  if (r.tier === 'LOCAL_GOV' && r.candidate.categories.includes(CHILD_GUIDANCE_HOTLINE_CATEGORY)) return CHILD_GUIDANCE_HOTLINE_DESCRIPTION
  if (r.tier === 'LOCAL_GOV') return localGovWindowDescription(r.candidate.categories, subject)
  if (r.tier !== 'PUBLIC') return null
  const type = publicWindowType(r.candidate)
  return type ? PUBLIC_WINDOW_DESCRIPTIONS[type] ?? null : null
}

// AI に渡す説明。掲載台帳の行に説明(団体の調べ、または役所の代表番号のように種類の説明では誤りになる窓口に付けたもの)があればそれを、
// 無ければ窓口の種類の説明を渡す
export function aiSummary(r: RankedCandidate, consultSummary: string | null | undefined, subject: SubjectType): string | null {
  return consultSummary ?? publicWindowDescription(r, subject)
}

// 全国の電話窓口の分け方: 緊急通報(110・119)か、分野の電話窓口か。全国の電話窓口でなければ null
export function hotlineClass(r: RankedCandidate): 'EMERGENCY' | 'FIELD' | null {
  if (r.tier !== 'HOTLINE') return null
  return r.candidate.categories.some((cat) => (EMERGENCY_CALL_CATEGORIES as readonly string[]).includes(cat)) ? 'EMERGENCY' : 'FIELD'
}

// 提案の 3 つを組む。
// AI が選んだとき(aiPicks が並び): AI が選んだもの(候補の中の id・重なりなし)だけを使い、AI が合わないと見たもので埋めない(#193)。
//   1. AI の順に 3 つまで取る。地域の公的な窓口は 1 つまで(民間の団体で合うものが 3 つあるときの並び。#173)
//   2. 3 つに足りなければ、1 で外した地域の公的な窓口(AI が選んだもの)で 3 つまで埋める(民間が足りないとき)
//   3. 民間の団体を先に、公的な窓口(自治体でない窓口と地域の公的な窓口)をその後ろに並べ直す
//   緊急通報(110・119)と分野の電話窓口はそれぞれ 1 つまで(民間の団体の枠を必ず 1 つ残す。AI への指示でも伝えるが、
//   #163 の確かめで分野の電話窓口を 2 つ選ぶことがあったので、選んだあとにも絞る)。全国の電話窓口の並びは AI の順のまま
// AI が使えなかったとき(null。失敗・未設定): 決まりの並びの上から 3 つ。緊急の電話窓口・地域の公的な窓口・
//   AI が選んだときだけ出す公的な窓口(RULE_FALLBACK_PUBLIC_CATEGORIES にないもの)は、相談に合うかを決まりでは見られないので入れない
export function pickSuggestions(ranked: readonly RankedCandidate[], aiPicks: readonly { id: string; reason: string | null }[] | null): Suggestion[] {
  const byId = new Map(ranked.map((r) => [r.candidate.id, r]))
  // 同じ名前の札を 2 つ並べない。先に選ばれたもの(AI の順・決まりの並びの順)の行を使う
  const shownNames = new Set<string>()
  const isNewName = (r: RankedCandidate) => {
    const key = nameKey(r.candidate.name)
    if (shownNames.has(key)) return false
    shownNames.add(key)
    return true
  }
  if (aiPicks === null) {
    return ranked
      .filter((r) => (r.tier === 'ORGANIZATION' || (r.tier === 'PUBLIC' && isRuleFallbackPublic(r.candidate))) && isNewName(r))
      .slice(0, SUGGESTION_COUNT)
      .map((r, i): Suggestion => ({ id: r.candidate.id, rank: i + 1, reason: null, method: 'RULE' }))
  }
  const chosen: Suggestion[] = []
  const usedClasses = new Set<string>()
  for (const p of aiPicks) {
    const r = byId.get(p.id)
    if (!r || chosen.some((s) => s.id === p.id)) continue
    const cls = hotlineClass(r)
    if ((cls && usedClasses.has(cls)) || !isNewName(r)) continue
    if (cls) usedClasses.add(cls)
    chosen.push({ id: p.id, rank: 0, reason: p.reason, method: 'AI' })
  }
  const isLocalGov = (s: Suggestion) => byId.get(s.id)?.tier === 'LOCAL_GOV'
  const picked: Suggestion[] = []
  const held: Suggestion[] = []
  for (const s of chosen) {
    if (picked.length >= SUGGESTION_COUNT) break
    if (isLocalGov(s) && picked.filter(isLocalGov).length >= LOCAL_GOV_WINDOW_LIMIT) held.push(s)
    else picked.push(s)
  }
  picked.push(...held.slice(0, SUGGESTION_COUNT - picked.length))
  return publicWindowsAfterOrganizations(picked, byId)
}

// 公的な窓口(自治体でない窓口と地域の公的な窓口)を、民間の支援団体の後ろに回す(ほかの並びは変えない)。順位を振り直す
export function publicWindowsAfterOrganizations(picked: readonly Suggestion[], byId: ReadonlyMap<string, RankedCandidate>): Suggestion[] {
  const tierOf = (s: Suggestion) => byId.get(s.id)?.tier
  const isWindow = (s: Suggestion) => tierOf(s) === 'PUBLIC' || tierOf(s) === 'LOCAL_GOV'
  const lastOrg = picked.reduce((last, s, i) => (tierOf(s) === 'ORGANIZATION' ? i : last), -1)
  const moved = picked.filter((s, i) => !(isWindow(s) && i < lastOrg))
  const windows = picked.filter((s, i) => isWindow(s) && i < lastOrg)
  const at = moved.findIndex((s) => s === picked[lastOrg]) + 1
  const ordered = lastOrg >= 0 ? [...moved.slice(0, at), ...windows, ...moved.slice(at)] : moved
  return ordered.map((s, i) => ({ ...s, rank: i + 1 }))
}

// 札に出す所在: 全国の団体は NATIONWIDE、相談者と違う都道府県の団体はその都道府県のコード、同じ都道府県なら null(#148)
export function areaNoteFor(c: Pick<SuggestCandidate, 'serviceScope' | 'serviceCodes' | 'prefectureCode'>, regionCode: string | null): { kind: 'NATIONWIDE' } | { kind: 'OTHER_PREFECTURE'; code: string | null } | null {
  if (c.serviceScope === 'NATIONWIDE') return { kind: 'NATIONWIDE' }
  if (regionCode && (c.prefectureCode === regionCode || c.serviceCodes.includes(regionCode))) return null
  return { kind: 'OTHER_PREFECTURE', code: c.prefectureCode }
}

// 相談者と違う都道府県の団体には、来所・訪問の手段を出さない(行けないので)
export function channelsForCard(channels: readonly string[], otherPrefecture: boolean): ConsultChannel[] {
  const shown = displayChannels(channels)
  return otherPrefecture ? shown.filter((ch) => (REMOTE_CHANNELS as readonly string[]).includes(ch)) : shown
}

// 画面に出す相談の手段(加点の対象の電話・オンラインを先に)
export function displayChannels(channels: readonly string[]): ConsultChannel[] {
  const order: ConsultChannel[] = ['PHONE', 'ONLINE', 'CHAT', 'EMAIL', 'FORM', 'VISIT', 'OUTREACH']
  return order.filter((ch) => channels.includes(ch))
}
