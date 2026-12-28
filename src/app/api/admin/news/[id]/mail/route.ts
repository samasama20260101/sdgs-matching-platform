// 運営｜お知らせをメールでも送る(#241)。GET = 選び方ごとの人数と、いままでの送り具合(testOnly = 本番でないので、試しの宛先にだけ送る) / POST = 送る(続きも同じ)。
// 1 つのお知らせの宛先は 1 回だけ作る。POST を何度呼んでも、まだの人にだけ送る
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { isMailableNews, isNewsMailAudience } from '@/lib/domain/newsMail'
import { isProductionDeployment } from '@/lib/deployEnv'
import type { NewsCategory } from '@/lib/constants/news'
import { deliverNewsMail, loadNewsMailing, newsMailRecipients, queueNewsMail } from '@/lib/server/newsMail'
import { openMailer } from '@/lib/server/notifyUser'

type Params = { params: Promise<{ id: string }> }

// 1 回の呼び出しで送り続ける時間。残りがあれば、画面がもう一度呼ぶ
const DELIVER_MS = 15_000

const fail = (status: number, error: string) => NextResponse.json({ error }, { status })

export async function GET(request: Request, { params }: Params) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const { id } = await params
  if (!isUuid(id)) return fail(404, 'お知らせが見つかりません')
  try {
    const [recipients, mailing] = await Promise.all([newsMailRecipients(), loadNewsMailing(id)])
    return NextResponse.json({ counts: { ALL: recipients.ALL.length, OPTED_IN: recipients.OPTED_IN.length }, mailing, testOnly: !isProductionDeployment() })
  } catch (e) {
    console.error('[admin/news/mail] get', e)
    return fail(500, '送信人数を取得できませんでした。戻って、もう一度お試しください')
  }
}

export async function POST(request: Request, { params }: Params) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const { id } = await params
  if (!isUuid(id)) return fail(404, 'お知らせが見つかりません')
  const { audience } = ((await request.json().catch(() => null)) ?? {}) as { audience?: unknown }
  if (!isNewsMailAudience(audience)) return fail(400, 'メールの送信先を選んでください')
  try {
    const { data: post, error } = await supabaseAdmin.from('news_posts').select('status, category, title').eq('id', id).maybeSingle()
    if (error) throw error
    if (!post) return fail(404, 'お知らせが見つかりません')
    if (post.status !== 'PUBLISHED') return fail(409, 'メールは、公開してから送信してください')
    if (!isMailableNews(post.category as NewsCategory)) return fail(409, '公開しましたが、メールは送信していません。メールで送信できるのは、種別が「お知らせ」か「メンテナンス」の記事だけです。メールも送信したいときは、種別を「お知らせ」にした記事を新しく作成してください。')
    if (!(await openMailer())) return fail(503, '公開しましたが、メールは送信していません。メール送信の設定が済んでいないためです。開発担当に連絡してください。')
    if (!(await loadNewsMailing(id))) {
      const queued = await queueNewsMail(id, audience, auth.appUser.id)
      if (queued === 0) return fail(409, 'メールの送信先がありません。「送信しない」を選んで公開してください')
      const { error: logError } = queued === null ? { error: null } : await supabaseAdmin.from('audit_logs').insert({
        actor_user_id: auth.appUser.id, action: 'news_mail_queued', target_table: 'news_posts', target_id: id, metadata: { title: post.title, audience, count: queued },
      })
      if (logError) console.error('[admin/news/mail] audit', logError)
    }
    await deliverNewsMail(id, DELIVER_MS)
    return NextResponse.json({ mailing: await loadNewsMailing(id) })
  } catch (e) {
    console.error('[admin/news/mail] post', e)
    return fail(500, 'メールの送信中にエラーが発生しました。「メールを送信する」を押すと、まだ送信していない人にだけ送信します')
  }
}
