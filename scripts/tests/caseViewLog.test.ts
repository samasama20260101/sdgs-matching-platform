// 運営が相談の本文を開いた記録。実行: npm run test:units
// 規約とポリシーで「確認の履歴を記録する」と約束しているので、本文を返す運営の API は必ず記録を通す
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(process.cwd(), 'src/app/api/admin')
const routes = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('route.ts'))
const readsBody = routes.filter((f) => /description_free|case_addenda|loadAddenda|loadOutcome/.test(readFileSync(join(dir, f), 'utf8')))
assert.deepEqual(readsBody.sort(), ['cases/[id]/route.ts', 'indicators/route.ts'], '本文を読む運営の API が変わった。記録を通しているか確かめて、この一覧を直す')
for (const f of readsBody) {
  const src = readFileSync(join(dir, f), 'utf8')
  assert.ok(/await logAdminCase(View|Excerpts)\(/.test(src), `${f} が開いた記録を残していない`)
}

// 記録に題と本文を入れない
const log = readFileSync(join(process.cwd(), 'src/lib/server/caseViewLog.ts'), 'utf8').replace(/^\s*\/\/.*$/gm, '')
assert.ok(!/title|description|body/.test(log), '記録に題・本文を入れない')
console.log('caseViewLog: ok')
