// はじめの質問と「マイページ」の変更の入力(純粋。API と画面の両方で使う)
import { z } from 'zod'
import { MAX_AGE } from '@/lib/domain/age'
import { locales } from '@/i18n/routing'
import { isCountryCode } from '@/lib/constants/countries'

export const DISPLAY_NAME_MAX = 20

// 規約 3 冊(src/content/legal/)の版。施行日で付ける(2027-01-04 は 2026-12-25 に代表が確定)。次に改めるときは、確定するまで -draft を付け、案を直すたびに -draft2 のように番号を上げる。変えると、次に入ったときに同意し直してもらう。
// 確定の日にやることは docs/operations.md §4.1
export const CURRENT_TERMS_VERSION = '2027-01-04'
export const CURRENT_PRIVACY_VERSION = '2027-01-04'
export const CURRENT_SUPPORTER_TERMS_VERSION = '2027-01-04'

// 支え手向け利用規約への同意。18歳以上で、住んでいる国の成人の年齢に達していることの申告と一緒にもらう(同意だけでは受け付けない)
export const supporterConsentShape = { acceptSupporterTerms: z.literal(true), declareAdult: z.literal(true) }

export function hasSupporterConsent(v: { acceptSupporterTerms?: boolean; declareAdult?: boolean }): boolean {
  return v.acceptSupporterTerms === true && v.declareAdult === true
}

const displayName = z
  .string()
  .transform((v) => v.normalize('NFKC').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1).max(DISPLAY_NAME_MAX))

const country = z.string().regex(/^[A-Z]{2}$/).refine(isCountryCode)
const regionCode = z.string().regex(/^[A-Z]{2}-[0-9A-Z]{1,3}$/).nullable().optional()
// 市区町村は自由入力にせず、全国地方公共団体コード(6 桁)で受ける(番地まで書けないように。#173)。
// 選んだ都道府県の中のものかは API が DB で確かめる
const municipalityCode = z.string().regex(/^[0-9]{6}$/).nullable().optional()
const age = z.number().int().min(0).max(MAX_AGE)
const locale = z.enum(locales)
// 国・都道府県・市区町村と言語。代理の登録(./proxy.ts)でも同じ形で受ける
export const regionShape = { country, regionCode, municipalityCode }
export { locale as localeSchema }

export const onboardingSchema = z.object({
  displayName,
  age,
  country,
  regionCode,
  municipalityCode,
  locale,
  acceptTerms: z.literal(true),
  // やりとりの訳の同意(任意。利用規約 第5条5項)
  translate: z.boolean().default(false),
})

export const profileUpdateSchema = z
  .object({ displayName, age, country, regionCode, municipalityCode, locale })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty' })
