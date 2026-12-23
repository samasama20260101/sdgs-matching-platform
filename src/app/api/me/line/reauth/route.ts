// LINE に入り直す入口(#181)。退会と「LINE を外す」の前に、LINE の権限を取り消すためのアクセストークンを本人からもらう。
// 返すのは LINE の認可の URL だけで、画面はそこへ移る。戻り先は /auth/line(/api/me/line/complete が仕上げる)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { canUnlinkLine, lineIdentityOf, LINE_REAUTH_TTL_SECONDS, signLineReauthState } from '@/lib/domain/lineLogin'
import { lineAuthorizeUrl, lineConfig, reauthRedirectUri, reauthSigningKey } from '@/lib/server/lineAuth'

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null
  const action = body?.action
  if (action !== 'unlink' && action !== 'withdraw') return NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })

  const config = lineConfig()
  if (!config) return NextResponse.json({ error: 'LINE は使えません', code: 'LINE_DISABLED' }, { status: 404 })
  if (!lineIdentityOf(auth.authUser.identities)) return NextResponse.json({ error: 'LINE がつながっていません', code: 'LINE_NOT_LINKED' }, { status: 409 })
  const providers = (auth.authUser.identities ?? []).map((i) => i.provider)
  if (action === 'unlink' && !canUnlinkLine(providers)) {
    return NextResponse.json({ error: 'ほかのログインの方法がないので外せません', code: 'LAST_METHOD' }, { status: 409 })
  }

  const state = await signLineReauthState(
    { uid: auth.authUser.id, action, exp: Math.floor(Date.now() / 1000) + LINE_REAUTH_TTL_SECONDS },
    reauthSigningKey(config),
  )
  const url = lineAuthorizeUrl(config, reauthRedirectUri(new URL(request.url).origin), state)
  return NextResponse.json({ url })
}
