// 会社に頼める製品やサービスの種類(#207)。会社の一覧(directory-data の data/company-listings)と同じ key と名前。
// 種類を選ぶ AI(src/lib/ai/prompts/chooseCompanyService.ts)・取り込み・運営の画面が使う。相談者の画面には種類を出さない。
// 医療・介護・保育・法律・貸金と債務・投資・探偵・占い・出会い・不用品の回収は、健康や家庭の事情が分かる、または被害の問題が多いので足さない
export const COMPANY_SERVICES = {
  MOVING: '引っ越し',
  HOME_REPAIR: '住宅の修繕',
  PLUMBING: '水回りの修理',
  ELECTRICAL: '電気工事',
  LOCKSMITH: '鍵の交換',
  PEST_CONTROL: '害虫の駆除',
  HOUSE_CLEANING: 'ハウスクリーニング',
  GARDENING: '庭木の手入れ',
  VACANT_HOUSE: '空き家の管理',
  ACCESSIBILITY_RENOVATION: '段差をなくす改修',
  SECURITY_EQUIPMENT: '防犯設備',
  DISASTER_SUPPLIES: '防災用品',
  APPLIANCE_REPAIR: '家電の修理',
  PC_REPAIR: 'パソコンの修理',
  DATA_RECOVERY: 'データの復旧',
  TELECOM_LINE: '通信回線',
  TRANSLATION: '翻訳',
  INTERPRETATION: '通訳',
  WEBSITE: 'ホームページ制作',
  BUSINESS_SYSTEM: '業務システム',
  ACCOUNTING_SOFTWARE: '会計ソフト',
  ATTENDANCE: '勤怠管理',
  PRINTING: '印刷',
  DESIGN: 'デザイン',
  PHOTO_VIDEO: '写真と動画の撮影',
  FREIGHT: '運送',
  WAREHOUSE: '倉庫',
  EQUIPMENT_REPAIR: '設備の修理',
  ENERGY_SAVING: '省エネ設備',
  SOLAR: '太陽光発電',
  ANALYSIS: '分析と測定',
  FOOD_TESTING: '食品の検査',
  TRAINING: '研修',
  SHUTTLE_BUS: '送迎バス',
  EVENT_RENTAL: 'イベント用品のレンタル',
} as const

export type CompanyServiceKey = keyof typeof COMPANY_SERVICES
export const COMPANY_SERVICE_KEYS = Object.keys(COMPANY_SERVICES) as CompanyServiceKey[]
export const isCompanyServiceKey = (value: unknown): value is CompanyServiceKey => typeof value === 'string' && Object.hasOwn(COMPANY_SERVICES, value)

// 対応する地域のうち、全国を表す値。ほかは JP-13 のような都道府県
export const NATIONWIDE = 'JP'
const PREFECTURE = /^JP-(0[1-9]|[1-3]\d|4[0-7])$/
export const isPrefectureCode = (value: unknown): value is string => typeof value === 'string' && PREFECTURE.test(value)
export const isCompanyArea = (value: unknown): value is string => value === NATIONWIDE || isPrefectureCode(value)

// 運営が掲載をやめるときの理由の字数
export const HIDE_REASON_MAX = 500
