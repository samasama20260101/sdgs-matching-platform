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
  assert.deepEqual(readers(/['"`]recruitment_applications['"`]/), [
    'app/api/support/orgs/[id]/recruitments/[rid]/applications/[aid]/route.ts',
    'app/api/support/recruit-applications/[id]/photo/route.ts',
    'lib/server/individualIdentity.ts',
    'lib/server/recruitments.ts',
  ])
  assert.deepEqual(readers(/\bshared_(name|skill_areas|region_country|region_code|remote_ok|note)\b/), ['app/api/support/recruit-applications/[id]/route.ts', 'lib/server/recruitments.ts'])
  // やりとりの画面は次の移行(v2_46)と一緒に作る。それまでは、どこも読まない
  assert.deepEqual(readers(/recruitment_messages/), [])
})

test('運営の API は、応募した人を読む道具を使わない', () => {
  for (const [f, text] of files.filter(([name]) => name.startsWith('app/api/admin/recruitments/'))) assert.doesNotMatch(text, /applicantsFor|myApplication|sharedCopy|photoOfApplicant|recruitment_applications/, f)
})
