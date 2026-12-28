// 返事のリマインドを、いつ・何件で送るか。まとめて送るメールの宛先の制限と、お知らせのメールの送り具合の数え方(#241)。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { planReplyReminder, type ReplyWait } from '../../src/lib/domain/replyReminder'
import { bulkMailAllows, mailFailure } from '../../src/lib/domain/bulkMail'
import { newsMailProgress } from '../../src/lib/domain/newsMail'
import { buildNewsEmail, buildReplyReminderEmail } from '../../src/lib/server/buttonEmail'

const at = (s: string) => new Date(`${s}+09:00`)
const wait = (since: string, firstReminded = false): ReplyWait => ({ offerId: `o-${since}`, messageId: `m-${since}`, since: at(since).toISOString(), firstReminded })

test('24 時間で 1 回、3 営業日を過ぎたら営業日ごと', () => {
  // 2026-12-14 は月曜。目安は 12/17(木)まで
  const since = '2026-12-14T10:00:00'
  const plan = (now: string, reminded = false) => planReplyReminder([wait(since, reminded)], at(now))
  assert.equal(plan('2026-12-15T09:59:00'), null)
  assert.deepEqual(plan('2026-12-15T10:00:00'), { waiting: 1, overdue: 0, firstReminders: [wait(since)] })
  assert.equal(plan('2026-12-15T11:00:00', true), null)
  assert.equal(plan('2026-12-17T20:00:00', true), null)
  for (const day of ['2026-12-18T08:00:00', '2026-12-21T08:00:00', '2026-12-28T08:00:00', '2027-01-04T08:00:00']) assert.deepEqual(plan(day, true), { waiting: 1, overdue: 1, firstReminders: [] })
})

test('土日・祝日・年末年始には送らず、次の営業日の最初の回にまとめて送る', () => {
  // 12/19 土・12/20 日・1/11 成人の日・12/29〜1/3 年末年始。日付は日本時間で見る(1/3 23:30 はまだ休み)
  const overdue = wait('2026-12-14T10:00:00', true)
  for (const day of ['2026-12-19T08:00:00', '2026-12-20T20:00:00', '2026-12-29T08:00:00', '2027-01-01T12:00:00', '2027-01-03T23:30:00', '2027-01-11T08:00:00']) assert.equal(planReplyReminder([overdue], at(day)), null, day)
  // 金曜の昼に受けた分の 24 時間の知らせは、土曜でなく月曜の朝
  const friday = wait('2026-12-18T12:00:00')
  assert.equal(planReplyReminder([friday], at('2026-12-19T12:00:00')), null)
  assert.deepEqual(planReplyReminder([friday], at('2026-12-21T08:00:00')), { waiting: 1, overdue: 0, firstReminders: [friday] })
})

test('件数は、待っている相談をすべて数える', () => {
  const plan = planReplyReminder([wait('2026-12-10T10:00:00', true), wait('2026-12-17T09:00:00'), wait('2026-12-18T07:00:00')], at('2026-12-18T08:00:00'))
  assert.deepEqual([plan?.waiting, plan?.overdue, plan?.firstReminders.length], [3, 1, 0])
  assert.equal(planReplyReminder([], at('2026-12-18T08:00:00')), null)
})

const ORIGIN = 'https://app.example'
test('リマインドの文: 件数・目安・開く先・止め方。件名は 1 つだけ', () => {
  const ja = buildReplyReminderEmail('ja', { waiting: 2, overdue: 1 }, ORIGIN)
  assert.equal(ja.subject, '明日もsamasama からのお知らせ')
  for (const s of ['あなたの返事を待っている相談が2件あります。そのうち1件は、返事の目安の3営業日を過ぎています。', 'https://app.example/support\n', '1日1回', '「通知設定」']) assert.ok(ja.text.includes(s), s)
  assert.ok(buildReplyReminderEmail('ja', { waiting: 2, overdue: 2 }, ORIGIN).text.includes('2件とも、返事の目安'))
  const first = buildReplyReminderEmail('ja', { waiting: 1, overdue: 0 }, ORIGIN).text
  assert.ok(first.includes('3営業日以内') && !first.includes('1日1回'))
  for (const [locale, words] of [['en', ['3 business days', '/en/support', 'My page → Notifications']], ['es', ['3 días hábiles', '/es/support', 'Mi página → Avisos']]] as const) {
    const mail = buildReplyReminderEmail(locale, { waiting: 3, overdue: 1 }, ORIGIN)
    for (const w of words) assert.ok(mail.text.includes(w) && mail.html.includes(w), `${locale} ${w}`)
  }
  // 団体の連絡先には、「マイページ」でなく団体のページでの止め方を書く
  const contact = buildReplyReminderEmail('ja', { waiting: 1, overdue: 0 }, ORIGIN, { id: 'o-9', name: 'テスト町 <福祉課>' })
  assert.ok(contact.text.includes('/support/org/o-9') && contact.text.includes('テスト町 <福祉課>') && !contact.text.includes('あなたの') && !contact.text.includes('通知設定'))
  assert.ok(contact.html.includes('テスト町 &#60;福祉課&#62;') && !contact.html.includes('<福祉課>'))
})

test('お知らせの文: 題と本文を全部書き、選び方で止め方を変える', () => {
  const post = { id: 'n-1', title: '規約を変えます <1月4日>', body: '## 変わること\n一つ目\n\n二つ目 & 三つ目' }
  const all = buildNewsEmail('ja', post, 'ALL', ORIGIN)
  assert.equal(all.subject, '明日もsamasama からのお知らせ')
  for (const s of [post.title, '■ 変わること\n一つ目', '二つ目 & 三つ目', 'https://app.example/news/n-1', 'メール通知をオフにしている方にも']) assert.ok(all.text.includes(s), s)
  assert.ok(all.html.includes('<b>変わること</b><br>一つ目') && all.html.includes('&#60;1月4日&#62;') && !all.html.includes('<1月'))
  assert.ok(buildNewsEmail('ja', post, 'OPTED_IN', ORIGIN).text.includes('「通知設定」'))
  const en = buildNewsEmail('en', post, 'ALL', ORIGIN)
  assert.ok(en.text.startsWith('This notice is written in Japanese.') && en.text.includes('https://app.example/en/news/n-1'))
})

test('本番のほかでは、試しの宛先にだけまとめて送る', () => {
  assert.equal(bulkMailAllows('hanako@example.com', 'production', undefined), true)
  for (const env of ['staging', 'development'] as const) {
    for (const list of [undefined, '', ' , ']) assert.equal(bulkMailAllows('hanako@example.com', env, list), false)
    assert.equal(bulkMailAllows('hanako@example.com', env, 'tester@example.com'), false)
    assert.equal(bulkMailAllows('Tester+a1@example.com', env, 'x@example.com, tester@example.com'), true)
    assert.equal(bulkMailAllows('tester@example.com.evil.test', env, 'tester@example.com'), false)
  }
})

test('送っていないと分かっている誤りだけ、あとで送り直す', () => {
  for (const code of ['E_DAILY_LIMIT_EXCEEDED', 'E_RATE_LIMIT_EXCEEDED']) assert.equal(mailFailure(code), 'RETRY')
  for (const code of ['E_DELIVERY_FAILED', 'E_INTERNAL_SERVER_ERROR', 'E_RECIPIENT_SUPPRESSED', undefined]) assert.equal(mailFailure(code), 'FAILED')
})

test('送っている途中で止まった人は、時間がたつと「分からない」に数える', () => {
  const now = new Date('2026-12-27T03:00:00Z')
  const row = (state: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED', attemptedAt: string | null = null) => ({ state, attemptedAt })
  assert.deepEqual(newsMailProgress([row('SENT'), row('PENDING'), row('FAILED'), row('SKIPPED'), row('SENDING', '2026-12-27T02:59:00Z'), row('SENDING', '2026-12-27T02:00:00Z')], now), { sent: 1, pending: 2, uncertain: 2 })
})

test('毎時の処理の式は、wrangler.jsonc の 2 つの環境と worker/index.ts で同じ', () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8')
  const routes = [...read('worker/index.ts').matchAll(/^ {2}'([\d*, -]+)': \[/gm)].map((m) => m[1])
  const crons = [...read('wrangler.jsonc').matchAll(/"triggers": \{ "crons": (\[[^\]]*\]) \}/g)].map((m) => JSON.parse(m[1]) as string[])
  assert.equal(crons.length, 2)
  for (const list of crons) assert.deepEqual(list, routes)
  // 呼ぶ先の API がすべてある
  const paths = [...read('worker/index.ts').matchAll(/'(\/api\/cron\/[\w-]+)'/g)].map((m) => m[1])
  assert.ok(paths.includes('/api/cron/lead-notices'))
  for (const path of paths) assert.match(read(`src/app${path}/route.ts`), /isValidCronAuthorization/)
})
