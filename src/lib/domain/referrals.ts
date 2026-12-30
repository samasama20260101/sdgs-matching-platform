// 待つあいだの近くの窓口(盤 13)を、だれの相談かで分ける(純粋関数)。
// 個人の窓口(よりそいホットラインなど)を会社の相談に出さず、事業者の窓口を個人の相談に出さない(2026-11-06 代表)。
// 窓口の種類の名前は directory_entries.categories と同じ(正本は directory-data の mappings/window-types.yaml)
import type { SubjectType } from './intake'

// 中小企業・小規模事業者だけの相談の窓口(会社として相談したときだけ出す)。よろず支援拠点・取引かけこみ寺・知財総合支援窓口と、
// directory-data#4 で足した事業承継・引継ぎ支援センター・中小企業活性化協議会・警察の法人専用のサイバー被害の窓口・
// IPA の企業組織向けサイバーセキュリティ相談窓口(#193)
export const BUSINESS_WINDOW_CATEGORIES = [
  'YOROZU_SUPPORT_CENTER',
  'TRADE_DISPUTE_HOTLINE',
  'IP_SUPPORT_HOTLINE',
  'BUSINESS_SUCCESSION_SUPPORT_CENTER',
  'SME_REVITALIZATION_COUNCIL',
  'POLICE_CYBER_BUSINESS_WINDOW',
  'IPA_CYBERSECURITY_BUSINESS_WINDOW',
] as const
// 働く人(個人)と事業主(会社)のどちらの相談も受ける窓口(個人・会社の両方に出す。#193)。
// 総合労働相談コーナー(都道府県労働局)と、外国人本人と外国人を雇う会社の両方が使う外国人在留総合インフォメーションセンター
export const PERSON_AND_BUSINESS_WINDOW_CATEGORIES = ['GENERAL_LABOR_CONSULTATION_CORNER', 'IMMIGRATION_INFORMATION_HOTLINE'] as const
// 会社の相談に出せる窓口
export const COMPANY_WINDOW_CATEGORIES = [...BUSINESS_WINDOW_CATEGORIES, ...PERSON_AND_BUSINESS_WINDOW_CATEGORIES] as const

export type ReferralAudience =
  | { kind: 'only'; categories: readonly string[] }
  | { kind: 'except'; categories: readonly string[] }
  | { kind: 'none' }

// 個人の相談には事業者だけの窓口を出さず、会社の相談には会社の相談を受ける窓口だけを出す。
// 地域・国の相談には自治体でない窓口を出さない(地域の相談に合う公害苦情相談窓口などは、地域の公的な窓口として localGovWindows.ts で扱う)
export function referralAudience(subject: SubjectType): ReferralAudience {
  switch (subject) {
    case 'PERSON':
      return { kind: 'except', categories: BUSINESS_WINDOW_CATEGORIES }
    case 'COMPANY':
      return { kind: 'only', categories: COMPANY_WINDOW_CATEGORIES }
    case 'COMMUNITY':
    case 'NATION':
      return { kind: 'none' }
  }
}

// 窓口がその相談に出せるか(種類のどれか1つが合えば出す)
export function fitsAudience(categories: readonly string[], audience: ReferralAudience): boolean {
  if (audience.kind === 'none') return false
  const hit = categories.some((c) => audience.categories.includes(c))
  return audience.kind === 'only' ? hit : !hit
}
