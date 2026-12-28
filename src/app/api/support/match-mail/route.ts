// 支える｜ホームの「あなたに合う相談」に出す案内のもと: 合う相談が決まるだけ選んであるか・メールを受け取る設定か(出し分けは matchMailGuide)
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireFace } from '@/lib/server/supportAuth'
import { isMatchable } from '@/lib/domain/matchMail'

export async function GET(request: Request) {
  const auth = await requireFace(request, new URL(request.url).searchParams.get('face'))
  if ('response' in auth) return auth.response
  const { data, error } = await supabaseAdmin.from('notification_prefs').select('email_enabled').eq('user_id', auth.userId).maybeSingle()
  if (error) {
    console.error('[api/support/match-mail]', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ matchable: isMatchable(auth.rf), email: data?.email_enabled ?? false })
}
