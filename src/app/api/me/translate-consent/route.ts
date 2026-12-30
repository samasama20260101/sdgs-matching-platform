// やりとりの訳の同意(利用規約 第5条5項)。「マイページ」の設定と、やりとりの画面から変える
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { setTranslateConsent } from '@/lib/server/consents'

export async function PUT(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  const body = (await request.json().catch(() => null)) as { agree?: unknown } | null
  if (typeof body?.agree !== 'boolean') return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
  try {
    await setTranslateConsent(auth.appUser.id, body.agree)
  } catch (e) {
    console.error('[api/me/translate-consent]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
