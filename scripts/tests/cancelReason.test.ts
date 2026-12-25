// 相談を取り消す理由(#241)。実行: npm run test:units
// 支え手などの API が理由を返さないこと・理由のない取り消しを断ることは withdrawnCaseHidden.test.ts、退会での扱いは withdrawalErase.test.ts が見る
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CANCEL_NOTE_MAX_CHARS, CANCEL_REASONS, parseCancelReason } from '../../src/lib/domain/cancelReason'

// 理由は 1 つ必ず選ぶ。文章は書かなくてもよい
for (const reason of CANCEL_REASONS) assert.deepEqual(parseCancelReason(reason, undefined), { reason, note: null })
for (const reason of [undefined, null, '', 'no_reply', 'BECAUSE', 0, ['OTHER']]) assert.equal(parseCancelReason(reason, '文章だけ'), null)
assert.deepEqual(parseCancelReason('OTHER', '  \n '), { reason: 'OTHER', note: null })
assert.deepEqual(parseCancelReason('OTHER', ' 引っ越しました\n'), { reason: 'OTHER', note: '引っ越しました' })
assert.equal(parseCancelReason('OTHER', 'あ'.repeat(CANCEL_NOTE_MAX_CHARS))?.note?.length, CANCEL_NOTE_MAX_CHARS)
assert.equal(parseCancelReason('OTHER', 'あ'.repeat(CANCEL_NOTE_MAX_CHARS + 1)), null)
assert.equal(parseCancelReason('OTHER', { text: 'x' }), null)

// DB の CHECK と同じ値・同じ字数。DB は、理由のない取り消し(前の版のアプリ)を断らない
const root = process.cwd()
const sql = readFileSync(join(root, 'migrations/v2_30_case_cancel_reason.sql'), 'utf8')
assert.deepEqual(sql.match(/cancel_reason IN \(([^)]*)\)/)![1].match(/\w+/g), [...CANCEL_REASONS])
assert.equal(Number(sql.match(/char_length\(cancel_reason_note\) BETWEEN 1 AND (\d+)/)![1]), CANCEL_NOTE_MAX_CHARS)
assert.doesNotMatch(sql.replace(/^\s*--.*$/gm, ''), /cancel_reason[^;]*(SET NOT NULL|'CANCELLED')/)

// 3 言語に、選択肢がすべてある
for (const locale of ['ja', 'en', 'es']) {
  const { cancel } = JSON.parse(readFileSync(join(root, `messages/${locale}/consult.json`), 'utf8')) as { cancel: { reasons: Record<string, string> } }
  assert.deepEqual(Object.keys(cancel.reasons).sort(), [...CANCEL_REASONS].sort(), locale)
}

// 理由の列に触るのは、取り消す API(書くだけ)と、運営の相談の詳細だけ。AI に送る処理・支え手の API が読み始めたら気づけるようにする
const src = join(root, 'src')
const readers = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && readFileSync(join(src, f), 'utf8').includes('cancel_reason'))
assert.deepEqual(readers.sort(), ['app/api/admin/cases/[id]/route.ts', 'app/api/cases/[id]/actions/route.ts'])
