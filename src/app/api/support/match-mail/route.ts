// 支える｜ホームの「あなたに合う相談」に出す案内のもと: 合う相談が決まるだけ選んであるか・メールを受け取る設定か・地域を選べる国か(出し分けは matchMailGuide)
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireFace } from '@/lib/server/supportAuth'
import { isMatchable } from '@/lib/domain/matchMail'

export async function GET(request: Request) {
  const auth = await requireFace(request, new URL(request.url).searchParams.get('face'))
  if ('response' in auth) return auth.response
  const matchable = isMatchable(auth.rf)
  const [prefs, regions] = await Promise.all([
    supabaseAdmin.from('notification_prefs').select('email_enabled').eq('user_id', auth.userId).maybeSingle(),
    // 地域の一覧があるのは一部の国だけ(/api/regions)
    matchable ? null : supabaseAdmin.from('regions').select('code').eq('country', auth.rf.country).eq('level', 'prefecture').limit(1),
  ])
  const error = prefs.error ?? regions?.error
  if (error) {
    console.error('[api/support/match-mail]', error)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({ matchable, email: prefs.data?.email_enabled ?? false, regionsListed: regions === null || (regions.data ?? []).length > 0 })
}
