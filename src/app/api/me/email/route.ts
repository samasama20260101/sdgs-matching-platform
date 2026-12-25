// わたし｜ログインのメールアドレスの変更(#241)。
// ふつうの人は、画面が Auth を直接呼び(updateUser → verifyOtp)、今のアドレスと新しいアドレスの両方のコードを Auth が確かめる。ここが受け持つのは 2 つだけ。
//   GET: 画面の案内と順番を決めるための印。confirmedBy = このセッションで下の経路を使えるか / ready・waiting = ログインし直しに使える方法・まだ使えない方法 /
//     currentCodeSent = Auth が今のアドレスに送ったコードを待っているか(v2_31)
//   POST { email }・PUT { email, code }: 今のアドレスのメールを見られない人が、ほかのログインの方法(Google・LINE・個人の支え手の SMS)でログインし直したあとに、
//     新しいアドレスのコードだけで変える。使ってよいかは src/lib/domain/accountEmail.ts の checkRelogin だけで判定し、POST と PUT の両方で確かめる。
//     コードは Auth に作らせてアプリが送る(Auth に送らせると、使えなくなった今のアドレスにも送り、そのドメインがもうないと全体が失敗する)
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { readTokenAmr, requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { checkRelogin, normalizeEmail, reloginMethods, type ReloginInput, type ReloginMethod } from '@/lib/domain/accountEmail'
import { authUserIdsByEmail } from '@/lib/server/authUsers'
import { allowedByRateLimit } from '@/lib/server/rateLimit'
import { phoneNumberSince, phoneRecordToSave, savePhoneRecord } from '@/lib/server/supporterPhone'
import { openMailer } from '@/lib/server/notifyUser'
import { buildEmailChangeCodeEmail, buildEmailChangedEmail } from '@/lib/server/noticeEmail'

const SEND_LIMIT = { bucket: 'email-change-send', windowSeconds: 3600, max: 5 }
const VERIFY_LIMIT = { bucket: 'email-change-verify', windowSeconds: 3600, max: 10 }

const sendSchema = z.object({ email: z.string().max(254) })
const verifySchema = z.object({ email: z.string().max(254), code: z.string().regex(/^\d{6,8}$/) })

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status })
}
const serverError = (where: string, detail: unknown) => {
  console.error(`[api/me/email] ${where}`, detail)
  return fail(500, 'SERVER_ERROR', 'サーバーエラーが発生しました')
}

type Auth = Exclude<Awaited<ReturnType<typeof requireActiveAppUser>>, { response: NextResponse }>

// record: 今の番号がまだ記録にないとき(記録を始める前に確かめた人・番号を替えた人)、いまから使い始めたものとして記録する
async function reloginInput(auth: Auth, record = false): Promise<ReloginInput> {
  const { data: profile, error } = await supabaseAdmin.from('supporter_profiles').select('phone_verified_at, phone_key, phone_key_at').eq('user_id', auth.appUser.id).maybeSingle()
  if (error) throw error
  const phone = auth.authUser.phone && auth.authUser.phone_confirmed_at ? auth.authUser.phone : null
  let since = await phoneNumberSince(profile, phone)
  if (record && !since && phone && profile?.phone_verified_at) {
    const values = await phoneRecordToSave(profile, phone)
    if (values) {
      await savePhoneRecord(auth.appUser.id, values)
      since = values.phone_key_at
    }
  }
  return {
    amr: readTokenAmr(auth.token),
    phoneConfirmedAt: phone ? auth.authUser.phone_confirmed_at : null,
    phoneNumberSince: since,
    supporterPhoneVerifiedAt: profile?.phone_verified_at as string | null | undefined,
    identities: auth.authUser.identities,
    now: Date.now(),
  }
}

// ほかの方法でログインし直した人だけを通す。2段階認証を登録している人は、それも済ませてから(Auth の updateUser と同じ決まり)
async function requireRelogin(request: Request): Promise<{ auth: Auth; current: string; method: ReloginMethod } | { response: NextResponse }> {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth
  const current = auth.authUser.email
  if (!current) return { response: fail(409, 'NO_EMAIL', 'メールアドレスがまだありません') }
  let checked
  try {
    checked = checkRelogin(await reloginInput(auth))
  } catch (e) {
    return { response: serverError('profile', e) }
  }
  if (checked.method === null) return { response: fail(403, checked.blocker, '今のメールアドレスで確かめてください') }
  if (auth.authUser.factors?.some((f) => f.status === 'verified') && auth.aal !== 'aal2') {
    return { response: fail(403, 'MFA_REQUIRED', '2段階認証を済ませてください') }
  }
  return { auth, current, method: checked.method }
}

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  let input: ReloginInput
  try {
    input = await reloginInput(auth, true)
  } catch (e) {
    return serverError('profile', e)
  }
  // 読めないときは false。画面は新しいアドレスのコードから聞き、Auth がまだ終わっていないと答えたら今のアドレスのコードも聞く
  const waiting = await supabaseAdmin.rpc('email_change_waits_for_current', { p_auth_user_id: auth.authUser.id })
  if (waiting.error) console.error('[api/me/email] state', waiting.error)
  return NextResponse.json({ confirmedBy: auth.authUser.email ? checkRelogin(input).method : null, ...reloginMethods(input), currentCodeSent: waiting.data === true })
}

export async function POST(request: Request) {
  const passed = await requireRelogin(request)
  if ('response' in passed) return passed.response
  const { auth, current } = passed
  const parsed = sendSchema.safeParse(await request.json().catch(() => null))
  const email = parsed.success ? normalizeEmail(parsed.data.email) : null
  if (!email) return fail(400, 'INVALID', 'メールアドレスの形を確かめてください')
  if (email === current.toLowerCase()) return fail(409, 'SAME', '今のメールアドレスと同じです')
  if (!(await allowedByRateLimit(SEND_LIMIT, auth.authUser.id))) return fail(429, 'TOO_MANY', '続けて送りすぎました')
  const mailer = await openMailer()
  if (!mailer) return serverError('mailer', 'メールを送れない環境です')

  let holders: string[]
  try {
    holders = await authUserIdsByEmail(email)
  } catch (e) {
    return serverError('lookup', e instanceof Error ? e.message : e)
  }
  if (holders.length > 0) return fail(409, 'TAKEN', 'このメールアドレスは、ほかのアカウントで使われています')

  const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'email_change_new', email: current, newEmail: email })
  if (error) return error.code === 'email_exists' ? fail(409, 'TAKEN', 'このメールアドレスは、ほかのアカウントで使われています') : serverError('code', error.code ?? error.status)
  if (!(await mailer.send(email, buildEmailChangeCodeEmail(auth.appUser.locale, link.properties.email_otp)))) return serverError('send', 'コードのメールを送れませんでした')
  return NextResponse.json({ ok: true })
}

export async function PUT(request: Request) {
  const passed = await requireRelogin(request)
  if ('response' in passed) return passed.response
  const { auth, current, method } = passed
  const userId = auth.authUser.id
  const parsed = verifySchema.safeParse(await request.json().catch(() => null))
  const email = parsed.success ? normalizeEmail(parsed.data.email) : null
  if (!parsed.success || !email) return fail(400, 'INVALID', '入力を確かめてください')
  if (!(await allowedByRateLimit(VERIFY_LIMIT, userId))) return fail(429, 'TOO_MANY', '続けて試しすぎました')

  // この人が、いま変えようとしているアドレスか(POST で generateLink が Auth に書いた値)
  if ((auth.authUser.new_email ?? '').toLowerCase() !== email) return fail(400, 'CODE_WRONG', 'コードが違うか、期限が切れています')

  // 新しいアドレスに届いたコードかを Auth に確かめさせる。セッションは端末に残さない
  const verifier = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
  const { data: verified, error: verifyError } = await verifier.auth.verifyOtp({ email, token: parsed.data.code, type: 'email_change' })
  if (verifyError) return verifyError.status === 429 ? fail(429, 'TOO_MANY', '続けて試しすぎました') : fail(400, 'CODE_WRONG', 'コードが違うか、期限が切れています')

  if (verified.session) {
    // double_confirm_changes = false の環境では、ここで Auth が変え終えて、今までのアドレスへの知らせも送っている。できたセッションは使わないので消す
    await verifier.auth.signOut({ scope: 'local' })
    if (verified.session.user.id !== userId) return fail(400, 'CODE_WRONG', 'コードが違うか、期限が切れています')
  } else {
    // true の環境では、今のアドレスの確かめが残っている。ログインし直したことで本人と確かめたので、代わりにここで確定する
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { email, email_confirm: true })
    // コードはもう使い終わっているので、同じコードでは続けられない。画面は、はじめからの所に戻す
    if (error) {
      if (error.code === 'email_exists') return fail(409, 'TAKEN', 'このメールアドレスは、ほかのアカウントで使われています')
      console.error('[api/me/email] update', error.code ?? error.status)
      return fail(500, 'RESTART', 'アドレスを変えられませんでした。はじめからやり直してください')
    }
    // 管理 API で変えたときは Auth が知らせを送らないので、今までのアドレスにアプリから送る(心当たりのない人が気づけるように)
    const mailer = await openMailer()
    if (!mailer || !(await mailer.send(current, buildEmailChangedEmail(auth.appUser.locale, mailer.origin)))) console.error('[api/me/email] 今までのアドレスに知らせを送れませんでした')
  }
  // アドレスは残さない
  const { error: logError } = await supabaseAdmin.from('audit_logs').insert({
    actor_user_id: auth.appUser.id, action: 'person.email_change_by_relogin', target_table: 'users', target_id: auth.appUser.id, metadata: { method },
  })
  if (logError) console.error('[api/me/email] audit', logError.code)
  return NextResponse.json({ ok: true })
}
