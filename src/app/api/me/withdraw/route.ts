// 退会(v2.0)。本体は src/lib/server/withdraw.ts。
// LINE がつながっている人は、LINE の権限を取り消すために入り直してもらう(/api/me/line/reauth → /api/me/line/complete)。
// LINE に入れない人だけは skipLine で取り消さずに退会できる(LINE のアプリの「連動アプリ」から本人が外せると画面で案内する)
// GET: 退会の画面に出すもの(取り下げになる相談の数・次の管理の人を選ぶ団体・閉じることになる団体・自分の相談の数・すべて消えるか)
// POST { confirm: true, eraseContents, skipLine?, successors? }: eraseContents は、本人が「相談の内容も消す」を選んだか(選んだかが分からないまま退会させない)。successors は、ただ 1 人の管理の人になっている団体の id → 次の管理の人の所属の id
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { lineIdentityOf, withdrawLineStep } from '@/lib/domain/lineLogin'
import { withdrawErasure } from '@/lib/domain/withdraw'
import { lineConfig } from '@/lib/server/lineAuth'
import { finishWithdraw, startWithdraw, successorsSchema, withdrawPreview } from '@/lib/server/withdraw'

const schema = z.object({ confirm: z.literal(true), skipLine: z.boolean().optional(), eraseContents: z.boolean(), successors: successorsSchema })

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  try {
    return NextResponse.json(await withdrawPreview(auth.appUser.id, !auth.consents.terms))
  } catch (e) {
    console.error('[api/me/withdraw] preview', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })

  const step = withdrawLineStep({
    lineLinked: lineIdentityOf(auth.authUser.identities) !== null,
    lineConfigured: lineConfig() !== null,
    reauthenticated: false,
    skipLine: body.data.skipLine === true,
  })
  if (step === 'reauth') {
    return NextResponse.json({ error: 'LINE に入り直してから退会してください', code: 'LINE_REAUTH' }, { status: 409 })
  }

  const started = await startWithdraw(auth.appUser.id, body.data.successors, withdrawErasure(auth.consents, body.data.eraseContents))
  if (!started.ok) {
    if (started.code === 'LAST_OWNER') {
      return NextResponse.json({ error: '次の管理者を選んでから退会してください', code: 'LAST_OWNER' }, { status: 409 })
    }
    if (started.code === 'FAILED') return NextResponse.json({ error: '退会できませんでした', code: started.detail }, { status: 400 })
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }

  await finishWithdraw(auth.appUser.id, auth.authUser.id, step === 'proceedWithoutRevoke' ? { line: 'not_revoked' } : {}, started)
  return NextResponse.json({ ok: true })
}
