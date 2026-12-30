// 規約への同意が今の版のものか(純粋関数)。版は src/lib/validation/person.ts。
// 版を上げると、次に入ったときに同意し直してもらう。同意するまで、その人の画面と API は止まる(API は src/lib/api/auth.ts):
//   - terms: 利用規約とプライバシーポリシー(全員)
//   - supporter: 支え手向け利用規約(支える側の人だけ。相談する側の画面は止めない)。
//     18歳以上で、住んでいる国の成人の年齢に達していることの申告も一緒にもらい、申告がなければ記録しない
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '@/lib/validation/person'

// 同意の画面で、外国の会社に渡す情報のくわしい説明を、最初から開いて出すか(true)、閉じて出すか(false)。
// 閉じて出してよいかを弁護士に確かめるまでは、開いて出す。閉じても、国の名前と、その国の制度のページへのリンクは画面に出る(利用規約 第5条3項・ポリシー 第6条4項の約束)
export const ABROAD_DETAILS_OPEN: boolean = true

export type ConsentRow = { document: string; version: string }
export type ConsentStatus = { terms: boolean; supporter: boolean }

export function consentStatus(rows: readonly ConsentRow[]): ConsentStatus {
  const has = (document: string, version: string) => rows.some((r) => r.document === document && r.version === version)
  return {
    terms: has('TERMS', CURRENT_TERMS_VERSION) && has('PRIVACY', CURRENT_PRIVACY_VERSION),
    supporter: has('SUPPORTER_TERMS', CURRENT_SUPPORTER_TERMS_VERSION),
  }
}

// API が「同意し直してください」と返すときの印。画面はこれを受け取ると /api/me を読み直し、同意の画面を出す
export const CONSENT_OUTDATED_CODES = ['TERMS_CONSENT_REQUIRED', 'SUPPORTER_CONSENT_REQUIRED'] as const

export function isConsentOutdatedCode(code: string | undefined): boolean {
  return (CONSENT_OUTDATED_CODES as readonly string[]).includes(code ?? '')
}
