// LINE で入ったばかりで、最初の質問に答える前のアカウントを消す(#181)。
// 前にメールアドレスで使っていた人が LINE で入ると、別のアカウントができる。そのまま進ませず、
// このアカウントを消してから、メールアドレスで入り直して「わたし」で LINE をつないでもらう
// (消さないと、その LINE はこのアカウントにつながったままで、メールのアカウントにつなげない)。
// 消せるのは、users の行がまだない(最初の質問に答えていない)・ログインの方法が LINE だけのアカウントだけ
import { NextResponse } from 'next/server'
import { requireAuthUser } from '@/lib/api/auth'
import { isLineOnly } from '@/lib/domain/lineLogin'
import { supabaseAdmin } from '@/lib/supabase/server'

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

  const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(auth.authUser.id)
  if (deleteError) {
    console.error('[api/me/discard-new] delete:', deleteError)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
