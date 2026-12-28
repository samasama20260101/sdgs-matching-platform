// 運営｜お知らせのメールを、押した本人のアドレスに試しに送る(#241)。中身は保存してある記事で、全員に送るものと同じ文
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { isNewsMailAudience } from '@/lib/domain/newsMail'
import { sendNewsMailTest } from '@/lib/server/newsMail'

const fail = (status: number, error: string) => NextResponse.json({ error }, { status })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const { id } = await params
  if (!isUuid(id)) return fail(404, 'お知らせが見つかりません')
  const { audience } = ((await request.json().catch(() => null)) ?? {}) as { audience?: unknown }
  if (!isNewsMailAudience(audience)) return fail(400, 'メールの送信先を選んでください')
  const to = auth.authUser.email
  if (!to) return fail(409, 'あなたのアカウントにメールアドレスが登録されていないため、テスト送信できませんでした。「マイページ」の画面でメールアドレスを登録してから、もう一度お試しください')
  const { data: post, error } = await supabaseAdmin.from('news_posts').select('id, title, body').eq('id', id).maybeSingle()
  if (error) {
    console.error('[admin/news/mail-test]', error)
    return fail(500, '保存したお知らせを読み込めなかったため、テスト送信できませんでした。もう一度お試しください')
  }
  if (!post) return fail(404, 'お知らせが見つかりません')
  if (!(await sendNewsMailTest(post as { id: string; title: string; body: string }, audience, to, auth.appUser.locale))) return fail(502, 'テストメールを送信できませんでした。もう一度「自分にテスト送信する」を押してください')
  return NextResponse.json({ to })
}
