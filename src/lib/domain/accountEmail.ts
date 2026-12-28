// ログインに使うメールアドレスの変更(#155。2026-12-25 の会議で、今のアドレスでも確かめる形に変えた。#241)。純粋関数だけを置く。
// - 本人が「マイページ」で変える: 今のアドレスに届くコードと、新しいアドレスに届くコードの両方で確定する。相談者も同じ。
//   確かめるのは画面でなく Auth(enable_confirmations と double_confirm_changes が両方 true のとき)。
//   ログインのアドレスと同じアドレスを持つ identity は、利用者が残っている間、最後の 1 つを外せない(DB の keep_login_identity、v2_32)。
//   つないだ Google などの identity が持つアドレスは、ログインのアドレスにそろう(DB の match_identity_email、v2_38。updated_at は変えない。ログインのアドレスがまだない人のものは、アドレスを持たない)。
//   Auth は 2 通を同時に送る(新しいアドレスを先に聞くのはこのため)。設定が false の環境では、新しいアドレスのコードだけで確定する
// - メールアドレスがまだない人(LINE だけで入っている人)が初めて登録する: 新しいアドレスのコードだけ
// - 今のアドレスのメールを見られない人
//   - 前から追加してある、ほかのログインの方法(Google・LINE・個人の支え手が確かめた電話番号の SMS)でログインし直した人:
//     新しいアドレスのコードだけで変えられる(利用規約 第2条3項の約束。/api/me/email。変えてよいかは、下の checkRelogin だけで判定する)
//   - 支援団体のメンバー: 運営が団体の管理の人に本人か確かめてから、運営の画面で変える(下の adminEmailChangeBlocker で判定)
//   - そのほかの人: ログインできているうちに LINE を追加してもらう。LINE も使わない人は、本人と確かめる方法がないので変えられない(利用規約 第2条3項)。
//     お問い合わせは案内せず、退会して登録し直すことを案内する(2026-12-25 に代表と決めた)
//   画面でどれを案内するかは lostEmailGuide
import { isSupporterPurpose } from './publicSupporter'
import { LINE_PROVIDER } from './lineLogin'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// 入力のメールアドレスを、比べられる形にする(前後の空白を除き、小文字に。Supabase の Auth も小文字で持つ)。形が違えば null
export function normalizeEmail(input: string): string | null {
  const email = input.trim().toLowerCase()
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return null
  return email
}

// 電話番号を Auth が持つ形(E.164、+ から始まる)にする。日本の番号は 090-1234-5678 のように 0 から書いてもよい。
// 「+81 090…」と国番号のあとに 0 を残した書き方も直す。全角の数字・空白・ハイフン・かっこは除く。形が違えば null
export function normalizePhone(input: string): string | null {
  const half = input.replace(/[０-９＋]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  let s = half.replace(/[\s\-‐−－ー().（）]/g, '')
  if (/^0\d{9,10}$/.test(s)) s = `+81${s.slice(1)}`
  else if (/^\+810\d{9,10}$/.test(s)) s = `+81${s.slice(4)}`
  else if (/^81\d{9,10}$/.test(s)) s = `+${s}`
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null
}

export type AdminEmailChangeTarget = {
  // 変える人(users)。運営のアカウント(ADMIN)は運営の画面では変えない
  user: { role: string; isSuspended: boolean } | null
  // 運営が本人か確かめるときに使った団体
  organization: { application: unknown; status: string } | null
  // その団体での所属。今いるメンバー(ACTIVE)だけ
  membershipStatus: string | null
}

export type AdminEmailChangeBlocker = 'NO_USER' | 'ADMIN_ACCOUNT' | 'SUSPENDED' | 'NO_ORGANIZATION' | 'NOT_SUPPORT_ORGANIZATION' | 'NOT_MEMBER'

// 運営の画面でアドレスを変えてよいか。変えてよければ null、だめなら理由を返す。
// 本人かどうかは団体の管理の人に確かめるので、相談者の会社・地域(相談のための団体)だけに入っている人は対象にしない
export function adminEmailChangeBlocker(target: AdminEmailChangeTarget): AdminEmailChangeBlocker | null {
  if (!target.user) return 'NO_USER'
  if (target.user.role === 'ADMIN') return 'ADMIN_ACCOUNT'
  if (target.user.isSuspended) return 'SUSPENDED'
  if (!target.organization || target.organization.status === 'ARCHIVED') return 'NO_ORGANIZATION'
  if (!isSupporterPurpose(target.organization.application)) return 'NOT_SUPPORT_ORGANIZATION'
  if (target.membershipStatus !== 'ACTIVE') return 'NOT_MEMBER'
  return null
}

// Auth がアドレスの変更を断ったときに、画面に出す言葉の種類
export type EmailChangeError = 'TAKEN' | 'TOO_MANY' | 'NEEDS_MFA' | 'INVALID' | 'FAILED'

export function emailChangeError(err: { code?: string; status?: number }): EmailChangeError {
  if (err.code === 'email_exists' || err.code === 'user_already_exists' || err.code === 'conflict') return 'TAKEN'
  if (err.status === 429 || err.code === 'over_email_send_rate_limit' || err.code === 'over_request_rate_limit') return 'TOO_MANY'
  if (err.code === 'insufficient_aal') return 'NEEDS_MFA'
  if (err.code === 'email_address_invalid' || err.code === 'validation_failed') return 'INVALID'
  return 'FAILED'
}

// 支え手の電話番号の確認(updateUser({ phone }))を Auth が断ったときに、画面に出す言葉の種類。
// SMS の会社(Twilio)が断ると、Auth は sms_send_failed に会社の言葉をそのまま載せて返す。
// 番号の形が違うとき(Twilio の 60200)だけは番号の直しを促し、それ以外(会社側の審査や設定の不足など)は送れなかったと出す
export type PhoneChangeError = 'TAKEN' | 'TOO_MANY' | 'INVALID' | 'SEND_FAILED' | 'FAILED'

export function phoneChangeError(err: { code?: string; status?: number; message?: string }): PhoneChangeError {
  if (err.code === 'phone_exists') return 'TAKEN'
  if (err.status === 429 || err.code === 'over_sms_send_rate_limit' || err.code === 'over_request_rate_limit') return 'TOO_MANY'
  if (err.code === 'validation_failed') return 'INVALID'
  if (err.code === 'sms_send_failed') {
    return /errors\/60200|Invalid parameter `To`/.test(err.message ?? '') ? 'INVALID' : 'SEND_FAILED'
  }
  return 'FAILED'
}

// ---------------------------------------------------------------------------
// 今のアドレスでは確かめず、ほかのログインの方法でログインし直したことで本人と確かめる(#241)
// ---------------------------------------------------------------------------
// ログインし直してから変え終えるまでの時間。ログインしたままの端末を、あとから別の人が使っても変えられないように短くする
export const RELOGIN_FRESH_MINUTES = 30
// ログインの方法を足してから(電話番号は替えてから)使えるようになるまでの日数。どれもログイン中の端末から足せるので、
// 足したばかりの方法を本人の証しにすると、端末を手にした人が自分の LINE をつないで、アドレスまで変えられる
export const METHOD_SETTLED_DAYS = 7
// Auth は、ログインの記録(電話番号の確認の日時・identity の updated_at)を書くのと同じ処理の中でセッションを作る。その 2 つが同じときのものと見る幅
const SAME_LOGIN_MS = 5000

export type ReloginMethod = 'PHONE' | 'GOOGLE' | 'LINE'
const IDENTITY_METHOD: Record<string, ReloginMethod> = { google: 'GOOGLE', [LINE_PROVIDER]: 'LINE' }

export type ReloginInput = {
  // アクセストークンの amr(このセッションが、どの方法でいつ入ったか)
  amr: unknown
  // Auth: 電話番号を最後に確かめた日時(SMS で入るたびに変わる)
  phoneConfirmedAt: string | null | undefined
  // Auth の今の番号を使い始めた日時(src/lib/server/supporterPhone.ts の phoneNumberSince)。記録と違う番号・記録がないときは null
  phoneNumberSince: string | null | undefined
  // 個人の支え手として、電話番号の確認を記録した日時(supporter_profiles.phone_verified_at)
  supporterPhoneVerifiedAt: string | null | undefined
  // Auth: つながっている Google・LINE など。Google と LINE の updated_at が変わるのは、その方法で入ったときだけ
  // (last_sign_in_at は、名前と違ってログインしても変わらない)
  identities: readonly { provider: string; created_at?: string | null; updated_at?: string | null }[] | null | undefined
  now: number
}
export type ReloginBlocker =
  // メールのコードで入ったまま、またはどの方法で入ったか分からない
  | 'NOT_RELOGIN'
  // ログインし直してから時間がたった
  | 'LOGIN_TOO_OLD'
  // その方法を足した・電話番号を替えたばかり、またはいつ足したかが分からない
  | 'METHOD_TOO_NEW'

const timeOf = (v: string | null | undefined) => (v ? Date.parse(v) : Number.NaN)

// amr から、その方法で入った時刻(ミリ秒)。Auth はメールのコードも SMS のコードも 'otp'、Google も LINE も 'oauth' と書く
function loginAt(amr: unknown, method: 'otp' | 'oauth'): number {
  if (!Array.isArray(amr)) return Number.NaN
  const times = amr.flatMap((e) => {
    const entry = (e ?? {}) as { method?: unknown; timestamp?: unknown }
    return entry.method === method && typeof entry.timestamp === 'number' ? [entry.timestamp * 1000] : []
  })
  return times.length > 0 ? Math.max(...times) : Number.NaN
}

type Candidate = { method: ReloginMethod; since: number; login: number; recordedAt: number }

function candidates(input: ReloginInput): Candidate[] {
  const phone = [timeOf(input.supporterPhoneVerifiedAt), timeOf(input.phoneConfirmedAt)]
  return [
    // 個人の支え手として確かめた電話番号だけ
    ...(phone.some(Number.isNaN) ? [] : [{ method: 'PHONE' as const, since: timeOf(input.phoneNumberSince), login: loginAt(input.amr, 'otp'), recordedAt: phone[1] }]),
    ...(input.identities ?? []).flatMap((i) => (Object.hasOwn(IDENTITY_METHOD, i.provider)
      ? [{ method: IDENTITY_METHOD[i.provider], since: timeOf(i.created_at), login: loginAt(input.amr, 'oauth'), recordedAt: timeOf(i.updated_at) }]
      : [])),
  ]
}

// このセッションで、今のアドレスを確かめずに変えてよいか。日時が 1 つでも欠けるときは変えさせない
export function checkRelogin(input: ReloginInput): { method: ReloginMethod; blocker: null } | { method: null; blocker: ReloginBlocker } {
  // 記録の時刻が重なる方法が 2 つあるときは、どちらで入ったか分からないので、両方が条件を満たすときだけ通す
  const used = candidates(input).filter((c) => Math.abs(c.recordedAt - c.login) <= SAME_LOGIN_MS)
  if (used.length === 0) return { method: null, blocker: 'NOT_RELOGIN' }
  if (!used.every((c) => input.now - c.login <= RELOGIN_FRESH_MINUTES * 60_000)) return { method: null, blocker: 'LOGIN_TOO_OLD' }
  if (!used.every((c) => isSettled(c.since, input.now))) return { method: null, blocker: 'METHOD_TOO_NEW' }
  return { method: used[0].method, blocker: null }
}

const isSettled = (since: number, now: number) => since <= now - METHOD_SETTLED_DAYS * 24 * 60 * 60_000

// ログインし直しに使える方法(ready)と、足したばかりでまだ使えない方法(waiting)。画面の案内に使う。いつ足したか分からない方法は、どちらにも入れない
export type ReloginMethods = { ready: ReloginMethod[]; waiting: ReloginMethod[] }
export function reloginMethods(input: ReloginInput): ReloginMethods {
  const known = candidates(input).filter((c) => !Number.isNaN(c.since))
  const ready = new Set(known.filter((c) => isSettled(c.since, input.now)).map((c) => c.method))
  return { ready: [...ready], waiting: [...new Set(known.map((c) => c.method))].filter((m) => !ready.has(m)) }
}

// 「今のアドレスのメールが見られない方」を押した人に見せる案内。当てはまるものを上から 1 つだけ選ぶ
export type LostEmailGuide =
  // もうログインし直してある。そのまま新しいアドレスのコードだけで変える
  | 'CONFIRMED'
  // ログアウトして、ほかの方法でログインし直す
  | 'RELOGIN'
  // 支援団体のメンバー。運営が団体の管理者に確かめる
  | 'MEMBER'
  // 足したばかりの方法が使えるようになるまで待つ
  | 'WAIT'
  // ログインできているうちに LINE を追加する
  | 'ADD_LINE'
  // LINE の入口を出していない人。変えられないので、退会して登録し直す
  | 'CANNOT'
export function lostEmailGuide(input: ReloginMethods & { confirmedBy: ReloginMethod | null; supporterMember: boolean; canAddLine: boolean }): LostEmailGuide {
  if (input.confirmedBy) return 'CONFIRMED'
  if (input.ready.length > 0) return 'RELOGIN'
  if (input.supporterMember) return 'MEMBER'
  if (input.waiting.length > 0) return 'WAIT'
  return input.canAddLine ? 'ADD_LINE' : 'CANNOT'
}

// ---------------------------------------------------------------------------
// 画面の順番(#241)
// ---------------------------------------------------------------------------
// どちらのアドレスに届いたコードを聞くか
export type EmailChangeStep = 'CURRENT' | 'NEW'
export type EmailChangeProgress = { steps: EmailChangeStep[]; index: number }

// コードを送ったあとの初め。今のアドレスにも送っていれば、今のアドレス → 新しいアドレスの順に聞く。
// 今のアドレスのコードが届かない人は、画面からいつでも新しいアドレスを先にできる(どちらが先でも確定する)。
// 送っていない(初めて登録する人・ほかの方法でログインし直した人・Auth の設定が false の環境)か、分からないときは、新しいアドレスから聞く
export function startEmailChange(currentCodeSent: boolean): EmailChangeProgress {
  return { steps: currentCodeSent ? ['CURRENT', 'NEW'] : ['NEW'], index: 0 }
}

// コードが合ったあと。finished は Auth がアドレスを変え終えたか(変え終えるとセッションが返る)。
// 最後まで聞いても終わっていなければ、まだ聞いていないほうを足す(今のアドレスに送ったかどうかを読めなかったとき)
export function advanceEmailChange({ steps, index }: EmailChangeProgress, finished: boolean): EmailChangeProgress | 'DONE' | 'FAILED' {
  if (finished) return 'DONE'
  if (index + 1 < steps.length) return { steps, index: index + 1 }
  const missing = (['CURRENT', 'NEW'] as const).find((s) => !steps.includes(s))
  return missing ? { steps: [...steps, missing], index: index + 1 } : 'FAILED'
}

// コードが違ったときに、どちらのアドレスのコードかを見直してもらうか。2 通は件名が同じで取り違えやすい。
// 1 通しか送っていないときは null(ログインのコードと同じ文を出す)
export function codeToRecheck({ steps, index }: EmailChangeProgress): EmailChangeStep | null {
  return steps.length > 1 ? steps[index] : null
}
