// src/app/api/contact/route.ts
// お問い合わせの受付。ログイン中なら Authorization の本人に結び付け、メールは Auth から取る(送られた値を信じない)。
// LINE だけで入っている人(#181)は Auth にメールがないので、画面で書いてもらった返事の宛先を使う
// ログインしていない人だけ、ボットよけの印(#225)と回数の上限を確かめる。Cloudflare に聞けない・回数を数えられないときは通す(相談する人を締め出さない)。
// 印がない人(部品が動かない端末)は少ない別枠で受け、運営への知らせに「ボットの確認なし」と書く
// 受け付けたら運営へ知らせる(#175。載せるのは番号・種類・ログインした人からか・ボットの確認なしで受けたかだけ。opsNotifyFormat.ts)
import { supabaseAdmin } from '@/lib/supabase/server'
import { getBearerToken } from '@/lib/api/auth'
import { contactDecision } from '@/lib/domain/turnstile'
import { clientIpFrom } from '@/lib/rateLimitKey'
import { notifyOps } from '@/lib/server/opsNotify'
import { allowedByRateLimit } from '@/lib/server/rateLimit'
import { findSubmitted, insertOnce, submissionKeyOf } from '@/lib/server/submission'
import { verifyTurnstile } from '@/lib/server/turnstile'
import { after, NextResponse } from 'next/server'

const MAX_NAME_LENGTH = 100
const MAX_EMAIL_LENGTH = 254
const MAX_ORGANIZATION_LENGTH = 120
const MAX_CATEGORY_LENGTH = 50
const MAX_MESSAGE_LENGTH = 5000
// ログインしていない人の回数の上限(端末ごと・全体)
const PER_DEVICE = { bucket: 'contact', windowSeconds: 10 * 60, max: 5 }
const PER_DAY = { bucket: 'contact-day', windowSeconds: 24 * 60 * 60, max: 200 }
// ボットよけの印がない人の別枠(全体)。端末ごとの上限も当てる
const UNCHECKED_PER_DAY = { bucket: 'contact-unchecked-day', windowSeconds: 24 * 60 * 60, max: 20 }

function sanitizeText(value: unknown, maxLength: number) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
}

export async function POST(request: Request) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: '必須項目が不足しています' }, { status: 400 })
    const accessToken = getBearerToken(request)
    const name = sanitizeText(body.name, MAX_NAME_LENGTH)
    let email = sanitizeText(body.email, MAX_EMAIL_LENGTH).toLowerCase()
    const organization = sanitizeText(body.organization, MAX_ORGANIZATION_LENGTH)
    const category = sanitizeText(body.category, MAX_CATEGORY_LENGTH)
    const message = sanitizeText(body.message, MAX_MESSAGE_LENGTH)

    let userId: string | null = null
    let role: string | null = null

    // ログイン済みの場合はユーザー情報を取得(メールは Auth のものを使う)
    if (accessToken) {
        const { data: { user } } = await supabaseAdmin.auth.getUser(accessToken)
        if (user) {
            const { data: userData } = await supabaseAdmin
                .from('users')
                .select('id, role')
                .eq('auth_user_id', user.id)
                .maybeSingle()
            if (userData) {
                userId = userData.id
                role = userData.role
                if (user.email) email = user.email.toLowerCase()
            }
        }
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !category || !message || (!userId && !name)) {
        return NextResponse.json({ error: '必須項目が不足しています' }, { status: 400 })
    }
    if (typeof body.message === 'string' && body.message.length > MAX_MESSAGE_LENGTH) {
        return NextResponse.json({ error: `お問い合わせ内容は${MAX_MESSAGE_LENGTH}文字以内で入力してください` }, { status: 400 })
    }

    const serverError = (e: unknown) => {
        console.error('[contact]', e)
        return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
    }
    // 返事が届かずに押し直されたお問い合わせには、1 回目の結果を返す。ボットよけと回数の上限より先に見る(受け付け済みなので、断らず、数えもしない)
    const submissionKey = await submissionKeyOf(request, 'inquiry', userId, userId ? { email, category, message } : { name, email, organization, category, message })
    try {
        const first = await findSubmitted('inquiries', submissionKey)
        if (first) return NextResponse.json({ ok: true, display_id: first.display_id })
    } catch (e) {
        return serverError(e)
    }

    let unchecked = false
    if (!userId) {
        const refused = () => NextResponse.json({ error: '送信の確認ができませんでした', code: 'CAPTCHA_FAILED' }, { status: 403 })
        const outcome = await verifyTurnstile({ token: body.turnstileToken, action: 'contact', headers: request.headers })
        const decision = contactDecision(outcome)
        if (decision === 'refuse') return refused()
        unchecked = decision === 'acceptUnchecked'
        // 数えるのは印を確かめたあと(断った送信で、ほかの人の分の回数を使い切らせない)。端末ごとの上限を超えた分は全体に数えない
        const tooMany = () => NextResponse.json({ error: '送信の回数の上限を超えました', code: 'RATE_LIMIT' }, { status: 429 })
        if (!(await allowedByRateLimit(PER_DEVICE, clientIpFrom(request.headers) ?? 'unknown', true))) return tooMany()
        // 印がない人の分は別枠だけで数え、確かめた人の枠(PER_DAY)を減らさない。別枠を超えたら、確認ができなかったときの案内を出す
        if (unchecked) {
            if (!(await allowedByRateLimit(UNCHECKED_PER_DAY, 'all', true))) return refused()
        } else if (!(await allowedByRateLimit(PER_DAY, 'all', true))) return tooMany()
    }

    let submitted
    try {
        submitted = await insertOnce('inquiries', {
            display_id: '',  // トリガーで自動採番
            user_id: userId,
            role,
            name: userId ? null : name,        // ログイン済みはnull
            email,
            organization: userId ? null : organization,
            phone: null,
            category,
            message,
        }, submissionKey)
    } catch (e) {
        return serverError(e)
    }
    const { row: data, repeated } = submitted
    if (repeated) return NextResponse.json({ ok: true, display_id: data.display_id })

    // 運営への知らせは返事のあとで(返事を待たせない)
    after(() => notifyOps({ kind: 'NEW_INQUIRY', displayId: data.display_id, category, member: userId !== null, unchecked })
        .catch((e) => console.error('[contact] notify:', e)))

    return NextResponse.json({ ok: true, display_id: data.display_id })
}
