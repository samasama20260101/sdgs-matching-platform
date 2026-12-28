// 手伝いの募集(#242)の応募の写しとやりとりを読むファイルを固定する。AI・運営・集計・返事の催促は読まない(プライバシーポリシー 第10条・第11条1項)。
// ここに足すときは、だれに見せるかの表(docs/v2_design.md §3)と、人 × API の総当たり(recruitmentApi.test.ts)も一緒に直す。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const src = join(process.cwd(), 'src')
const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => [f.replaceAll('\\', '/'), readFileSync(join(src, f), 'utf8')] as const)
const readers = (pattern: RegExp) => files.filter(([, text]) => pattern.test(text)).map(([f]) => f).sort()

test('応募の表と写しを読むのは、決まったファイルだけ', () => {
  // ほかの表からの埋め込み(select('…, recruitment_applications(…)'))でも読めるので、引用符で囲まれていない語も探す
  assert.deepEqual(readers(/\brecruitment_applications\b/), [
    'app/api/support/orgs/[id]/recruitments/[rid]/applications/[aid]/route.ts',
    'app/api/support/recruit-applications/[id]/photo/route.ts',
    // 手伝いの記録が、どの団体の募集かを引く。番号だけで、写しは読まない
    'lib/server/contributions.ts',
    'lib/server/individualIdentity.ts',
    'lib/server/recruitments.ts',
  ])
  assert.deepEqual(readers(/\bshared_(name|skill_areas|region_country|region_code|remote_ok|note)\b/), ['app/api/support/recruit-applications/[id]/messages/route.ts', 'app/api/support/recruit-applications/[id]/route.ts', 'lib/server/recruitmentThread.ts', 'lib/server/recruitments.ts'])
})

test('参加が決まった人と団体のやりとりを読むのは、recruitmentThread.ts だけ。その部品を使うのは、やりとりの API だけ', () => {
  // submission.ts と、やりとりの API が表の名前を書くのは、同じ送信を 2 回入れないために番号だけを読むため
  assert.deepEqual(readers(/recruitment_messages/), ['app/api/support/recruit-applications/[id]/messages/route.ts', 'lib/server/recruitmentThread.ts', 'lib/server/submission.ts'])
  assert.deepEqual(readers(/recruitment_last_messages/), ['lib/server/recruitmentThread.ts'])
  assert.deepEqual(readers(/^import (?!type ).*\/recruitmentThread'/m), ['app/api/support/recruit-applications/[id]/messages/route.ts', 'app/api/support/recruit-applications/talks/route.ts'])
  // 中身を記録(ログ)に書かない
  assert.doesNotMatch(files.find(([f]) => f === 'lib/server/recruitmentThread.ts')![1], /console\./)
})

test('AI・運営・集計・返事のリマインド・翻訳・毎日の処理は、応募の写しとやりとりのどちらも読まない', () => {
  const outside = files.filter(([f]) => /^(app\/api\/(admin|cron)\/|lib\/ai\/|lib\/server\/(caseAi|caseKnowledge|suggestions|replyReminders|translations?|coordinator|recruitmentCleanup|recruitmentNotices))/.test(f))
  assert.ok(outside.length > 40, String(outside.length))
  for (const [f, text] of outside) assert.doesNotMatch(text, /recruitment_messages|recruitment_last_messages|recruitment_applications|recruitmentThread|\bshared_name|applicantsFor|myApplication/, f)
})

test('運営の API は、応募した人を読む道具を使わない', () => {
  for (const [f, text] of files.filter(([name]) => name.startsWith('app/api/admin/recruitments/'))) assert.doesNotMatch(text, /applicantsFor|myApplication|sharedCopy|photoOfApplicant|recruitment_applications/, f)
})
