// 退会(v2.0)。本体は src/lib/server/withdraw.ts。
// LINE がつながっている人は、LINE の権限を取り消すために入り直してもらう(/api/me/line/reauth → /api/me/line/complete)。
// LINE に入れない人だけは skipLine で取り消さずに退会できる(LINE のアプリの「連動アプリ」から本人が外せると画面で案内する)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { lineIdentityOf, withdrawLineStep } from '@/lib/domain/lineLogin'
import { lineConfig } from '@/lib/server/lineAuth'
import { finishWithdraw, startWithdraw } from '@/lib/server/withdraw'

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const body = (await request.json().catch(() => null)) as { confirm?: unknown; skipLine?: unknown } | null
  if (body?.confirm !== true) return NextResponse.json({ error: '確認が必要です', code: 'INVALID' }, { status: 400 })

  const step = withdrawLineStep({
    lineLinked: lineIdentityOf(auth.authUser.identities) !== null,
    lineConfigured: lineConfig() !== null,
    reauthenticated: false,
    skipLine: body.skipLine === true,
  })
  if (step === 'reauth') {
    return NextResponse.json({ error: 'LINE に入り直してから退会してください', code: 'LINE_REAUTH' }, { status: 409 })
  }

  const started = await startWithdraw(auth.appUser.id)
  if (!started.ok) {
    if (started.code === 'LAST_OWNER') {
      return NextResponse.json({ error: '管理の人になっている支援団体や会社・地域の管理を、別の人に替えてから退会してください', code: 'LAST_OWNER' }, { status: 409 })
    }
    if (started.code === 'FAILED') return NextResponse.json({ error: '退会できませんでした', code: started.detail }, { status: 400 })
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }

  await finishWithdraw(auth.appUser.id, auth.authUser.id, step === 'proceedWithoutRevoke' ? { line: 'not_revoked' } : {})
  return NextResponse.json({ ok: true })
}
