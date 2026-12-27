import 'server-only'

// お知らせのメール(#241)。だれに送るか・送れる種類の決まりは src/lib/domain/newsMail.ts、同じ人に 2 通送らないための記録は DB(migrations/v2_34)。
// 流れ: 公開 → 宛先をまとめて作る(1 つのお知らせに 1 回だけ)→ 少しずつ取り出して送る。
// 途中で止まっても、取り出していない分だけを続きから送る(画面がもう一度呼ぶ・毎時の処理 /api/cron/news-mail)。
// 送り始めてから結果が分からなくなった人には、送り直さない。アドレスは DB に書かず、送るときに Auth から読む
import { supabaseAdmin } from '@/lib/supabase/server'
import { mapInBatches } from '@/lib/concurrency'
import { newsMailProgress, type NewsMailAudience, type NewsMailProgress, type NewsMailState } from '@/lib/domain/newsMail'
import { buildNewsEmail } from './buttonEmail'
import { mayReceiveBulkMail, openMailer } from './notifyUser'

const PAGE = 1000
const CLAIM_SIZE = 20
const SEND_CONCURRENCY = 5

async function allRows<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const all: T[] = []
  for (;;) {
    const { data, error } = await read(all.length, all.length + PAGE - 1)
    if (error) throw error
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) return all
  }
}

// 確かめたメールアドレスのある Auth の利用者
async function authIdsWithEmail(): Promise<Set<string>> {
  const ids = new Set<string>()
  for (let page = 1; ; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: PAGE })
    if (error) throw error
    for (const u of data.users) if (u.email && u.email_confirmed_at && mayReceiveBulkMail(u.email)) ids.add(u.id)
    if (data.users.length < PAGE) return ids
  }
}

// 選び方ごとの宛先(users.id)
export async function newsMailRecipients(): Promise<Record<NewsMailAudience, string[]>> {
  const [withEmail, users, prefs] = await Promise.all([
    authIdsWithEmail(),
    allRows<{ id: string; auth_user_id: string }>((from, to) => supabaseAdmin.from('users').select('id, auth_user_id').is('withdrawn_at', null).order('id').range(from, to)),
    allRows<{ user_id: string }>((from, to) => supabaseAdmin.from('notification_prefs').select('user_id').eq('email_enabled', true).order('user_id').range(from, to)),
  ])
  const all = users.filter((u) => withEmail.has(u.auth_user_id)).map((u) => u.id)
  const optedIn = new Set(prefs.map((p) => p.user_id))
  return { ALL: all, OPTED_IN: all.filter((id) => optedIn.has(id)) }
}

export type NewsMailing = NewsMailProgress & { audience: NewsMailAudience; createdAt: string }

export async function loadNewsMailing(postId: string): Promise<NewsMailing | null> {
  const { data, error } = await supabaseAdmin.from('news_mailings').select('audience, created_at').eq('news_post_id', postId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const rows = await allRows<{ state: NewsMailState; attempted_at: string | null }>((from, to) =>
    supabaseAdmin.from('news_mail_recipients').select('state, attempted_at').eq('news_post_id', postId).order('user_id').range(from, to))
  return {
    audience: data.audience as NewsMailAudience,
    createdAt: data.created_at as string,
    ...newsMailProgress(rows.map((r) => ({ state: r.state, attemptedAt: r.attempted_at })), new Date()),
  }
}

// 宛先を作り、人数を返す。0 人なら作らない。このお知らせのメールをもう作ってあれば(同時に押したとき)、何もせず null
export async function queueNewsMail(postId: string, audience: NewsMailAudience, actorId: string): Promise<number | null> {
  const recipients = (await newsMailRecipients())[audience]
  if (recipients.length === 0) return 0
  const { data, error } = await supabaseAdmin.rpc('queue_news_mail', { p_post_id: postId, p_audience: audience, p_actor: actorId, p_user_ids: recipients })
  if (error) throw error
  return data === true ? recipients.length : null
}

async function setState(postId: string, userId: string, state: NewsMailState) {
  const { error } = await supabaseAdmin.from('news_mail_recipients').update({ state }).eq('news_post_id', postId).eq('user_id', userId)
  if (error) throw error
}

// まだの人に送る。budgetMs を過ぎたら、続きは次の呼び出しに任せる
export async function deliverNewsMail(postId: string, budgetMs: number): Promise<void> {
  const mailer = await openMailer()
  if (!mailer) return
  const [{ data: post, error }, { data: mailing, error: mError }] = await Promise.all([
    supabaseAdmin.from('news_posts').select('id, title, body').eq('id', postId).eq('status', 'PUBLISHED').maybeSingle(),
    supabaseAdmin.from('news_mailings').select('audience').eq('news_post_id', postId).maybeSingle(),
  ])
  if (error ?? mError) throw error ?? mError
  if (!post || !mailing) return
  const audience = mailing.audience as NewsMailAudience
  const startedAt = Date.now()
  while (Date.now() - startedAt < budgetMs) {
    const { data: claimed, error: cError } = await supabaseAdmin.rpc('claim_news_mail', { p_post_id: postId, p_limit: CLAIM_SIZE })
    if (cError) throw cError
    const ids = ((claimed ?? []) as { user_id: string }[]).map((r) => r.user_id)
    if (ids.length === 0) return
    const [{ data: users, error: uError }, { data: prefs, error: pError }] = await Promise.all([
      supabaseAdmin.from('users').select('id, auth_user_id, locale, withdrawn_at').in('id', ids),
      supabaseAdmin.from('notification_prefs').select('user_id').in('user_id', ids).eq('email_enabled', true),
    ])
    if (uError ?? pError) {
      // まだ 1 通も送っていないので、取り出した分を戻す
      await supabaseAdmin.from('news_mail_recipients').update({ state: 'PENDING' }).eq('news_post_id', postId).in('user_id', ids)
      throw uError ?? pError
    }
    const optedIn = new Set((prefs ?? []).map((p) => p.user_id as string))
    const states = await mapInBatches(ids, SEND_CONCURRENCY, async (id): Promise<NewsMailState> => {
      const user = (users ?? []).find((u) => u.id === id)
      // 宛先を作ったあとに、退会した・受け取りをやめた・アドレスがなくなった人には送らない
      if (!user || user.withdrawn_at || (audience === 'OPTED_IN' && !optedIn.has(id))) {
        await setState(postId, id, 'SKIPPED')
        return 'SKIPPED'
      }
      const { data: authUser, error: aError } = await supabaseAdmin.auth.admin.getUserById(user.auth_user_id as string)
      const to = authUser?.user?.email
      if (aError || !to || !mayReceiveBulkMail(to)) {
        const state = aError && aError.status !== 404 ? 'PENDING' : 'SKIPPED'
        await setState(postId, id, state)
        return state
      }
      const result = await mailer.deliver(to, buildNewsEmail(user.locale as string, { id: postId, title: post.title as string, body: post.body as string }, audience, mailer.origin))
      const state = result === 'RETRY' ? 'PENDING' : result
      await setState(postId, id, state)
      return state
    })
    // 上限に当たったときなど。続けても送れないので、次の回に任せる
    if (states.includes('PENDING')) return
  }
}

// 送り残しのあるお知らせを、毎時の処理で続きから送る
export async function resumeNewsMailings(budgetMs: number): Promise<number> {
  const { data, error } = await supabaseAdmin.from('news_mail_recipients').select('news_post_id').eq('state', 'PENDING').limit(PAGE)
  if (error) throw error
  const posts = [...new Set((data ?? []).map((r) => r.news_post_id as string))]
  for (const id of posts) await deliverNewsMail(id, budgetMs)
  return posts.length
}

// 運営が自分のアドレスに試しに送る。宛先の記録は作らない。送れなければ false
export async function sendNewsMailTest(post: { id: string; title: string; body: string }, audience: NewsMailAudience, to: string, locale: string): Promise<boolean> {
  const mailer = await openMailer()
  return mailer ? mailer.send(to, buildNewsEmail(locale, post, audience, mailer.origin)) : false
}
