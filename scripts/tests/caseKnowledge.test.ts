// 解決した相談の要約。実行: npm run test:units
// 相談者と支え手のやりとり(チャット)は利用者どうしの通信なので、要約に使わない・AI に渡さない(通信の秘密、2026-11-27)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildKnowledgePrompt, isSummaryRefused, parseKnowledge, withSummaryRefusal } from '../../src/lib/ai/prompts/caseKnowledge'

const prompt = buildKnowledgePrompt('<consultation>家賃が払えない</consultation>')
assert.ok(prompt.user.includes('<consultation>家賃が払えない</consultation>'))
assert.ok(!prompt.system.includes('家賃が払えない'), '相談を system に入れない')
assert.ok(!`${prompt.system}\n${prompt.user}`.includes('やりとり(同じく'), 'やりとりの欄を戻さない')

assert.deepEqual(parseKnowledge({ content: '家賃の相談。https://example.com' }), { content: '家賃の相談。', actions: '', aftermath: '' })
assert.equal(parseKnowledge({ content: '' }), null)
assert.equal(parseKnowledge({}), null)

// 要約を作る処理が messages の表を読まないこと
const src = readFileSync(join(process.cwd(), 'src/lib/server/caseKnowledge.ts'), 'utf8')
assert.ok(!/from\(['"]messages['"]\)/.test(src), 'caseKnowledge.ts は messages を読まない')

// 断られた印(#229): 分類の記録を残したまま足す。記録がない相談にも付けられる
const at = new Date('2026-12-23T00:00:00Z')
const classified = { version: 4, kind: 'CLASSIFICATION', title: '家賃が払えない' }
assert.deepEqual(withSummaryRefusal(classified, at), { ...classified, summary_refused_at: '2026-12-23T00:00:00.000Z' })
assert.deepEqual(withSummaryRefusal(null, at), { summary_refused_at: '2026-12-23T00:00:00.000Z' })
assert.equal(isSummaryRefused(withSummaryRefusal(classified, at)), true)
assert.equal(isSummaryRefused(classified), false)
assert.equal(isSummaryRefused(null), false)

// 毎日の処理が拾う相談は、出した人の今の規約への同意を確かめてから AI に送る
const missed = src.slice(src.indexOf('export async function summarizeMissedCases'))
assert.ok(missed.includes('withCurrentConsent('), '同意を確かめずに AI に送らない')
// 毎日の処理では、相談の状態の更新などをすべて終えてから要約を作る(時間切れで巻き込まない)
const cron = readFileSync(join(process.cwd(), 'src/app/api/cron/auto-close-cases/route.ts'), 'utf8')
const call = cron.indexOf('await summarizeMissedCases(')
assert.ok(call > 0 && !/supabaseAdmin|mapInBatches|pruneRateLimitHits/.test(cron.slice(call)), '要約は最後に作る')
console.log('caseKnowledge: ok')
