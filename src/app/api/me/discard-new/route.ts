// LINE で入ったばかりで、最初の質問に答える前のアカウントを消す(#181)。
// 前にメールアドレスで使っていた人が LINE で入ると、別のアカウントができる。そのまま進ませず、
// このアカウントを消してから、メールアドレスで入り直して「マイページ」で LINE をつないでもらう
// (消さないと、その LINE はこのアカウントにつながったままで、メールのアカウントにつなげない)。
// 消せるのは、users の行がまだない(最初の質問に答えていない)・ログインの方法が LINE だけのアカウントだけ。
// 画面が LINE で入った直後のアクセストークン(provider_token)を送ってきたら、本人の LINE のものと確かめてから
// LINE の権限も取り消す(入り直しをやめても、アカウントのない権限を残さない。LINE ログイン開発ガイドライン)。
// トークンがない(セッションの更新で消えた)・確かめられないときは取り消さずに消す。トークンは保存しない
import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/api/auth'
import { isLineOnly, lineIdentityOf } from '@/lib/domain/lineLogin'
import { deauthorizeLineUser, lineConfig, lineSubOfAccessToken } from '@/lib/server/lineAuth'
import { supabaseAdmin } from '@/lib/supabase/server'

async function revokeIfOwned(accessToken: unknown, linkedSub: string | undefined): Promise<'revoked' | 'alreadyRevoked' | 'failed' | 'skipped'> {
  const config = lineConfig()
  if (!config || !linkedSub || typeof accessToken !== 'string' || accessToken.length === 0 || accessToken.length > 4096) return 'skipped'
  const sub = await lineSubOfAccessToken(config, accessToken)
  if (sub !== linkedSub) return 'skipped'
  return deauthorizeLineUser(config, accessToken)
}

export async function POST(request: Request) {
  const auth = await requireAuthUser(request)
  if ('response' in auth) return auth.response

  const providers = (auth.authUser.identities ?? []).map((i) => i.provider)
  if (!isLineOnly(providers)) return NextResponse.json({ error: '消せないアカウントです', code: 'NOT_LINE_ONLY' }, { status: 409 })

  const { data: row, error } = await supabaseAdmin.from('users').select('id').eq('auth_user_id', auth.authUser.id).maybeSingle()
  if (error) {
    console.error('[api/me/discard-new] find:', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  if (row) return NextResponse.json({ error: '使い始めたアカウントは消せません', code: 'ONBOARDED' }, { status: 409 })

  const body = (await request.json().catch(() => null)) as { lineAccessToken?: unknown } | null
  const line = await revokeIfOwned(body?.lineAccessToken, lineIdentityOf(auth.authUser.identities ?? [])?.sub)
  if (line !== 'revoked') console.info('[api/me/discard-new] line not revoked:', line)

  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(auth.authUser.id)
  if (deleteError) {
    console.error('[api/me/discard-new] delete:', deleteError)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, line })
}
