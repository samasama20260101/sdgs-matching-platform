// AI の提供元・モデルの選び方、応答の読み取り、返事から JSON を取り出す処理(#198)。実行: npm run test:units
// 外部の API は呼ばない(Models API と Messages API の答えは、ここで作った形を渡す)
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DEFAULT_MODEL_FAMILY, FALLBACK_MODELS, chooseModel, pickLatestModel, resolveAiTarget } from '../../src/lib/ai/config'
import { parseJsonObject } from '../../src/lib/ai/json'
import { readReply } from '../../src/lib/ai/reply'
import { strictObject } from '../../src/lib/ai/schema'

// --- 提供元: Anthropic の鍵がなければ AI を使わない。ほかの会社の鍵があっても切り替えない(規約に書く送り先と一致させる)
assert.equal(resolveAiTarget({}), null)
assert.equal(resolveAiTarget({ OPENAI_API_KEY: 'o', XAI_API_KEY: 'x', GOOGLE_GEMINI_API_KEY: 'g', AI_PROVIDER: 'openai', AI_OPENAI_MODEL: 'gpt-6-luna' }), null)
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: '   ' }), null)

// 系統は既定 haiku。版は持たない(Models API から選ぶ)。考える量は書かなければ送らない
assert.deepEqual(resolveAiTarget({ ANTHROPIC_API_KEY: 'k' }), { provider: 'anthropic', apiKey: 'k', family: 'haiku', effort: null, thinkingDisabled: false })
assert.equal(DEFAULT_MODEL_FAMILY, 'haiku')
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_MODEL_FAMILY: ' Sonnet ' })?.family, 'sonnet')
// 綴りの誤り(記号・版を書いたもの)は既定の系統に戻す
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_MODEL_FAMILY: 'claude-haiku-5-5' })?.family, 'haiku')

// 用途だけの系統: 提案は AI_ANTHROPIC_SUGGEST_MODEL_FAMILY。書かない・綴りの誤りなら全体の系統を使い、ほかの用途には効かない
const suggestEnv = { ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_MODEL_FAMILY: 'haiku', AI_ANTHROPIC_SUGGEST_MODEL_FAMILY: 'sonnet' }
assert.equal(resolveAiTarget(suggestEnv, 'suggest')?.family, 'sonnet')
assert.equal(resolveAiTarget(suggestEnv, 'classify')?.family, 'haiku')
assert.equal(resolveAiTarget(suggestEnv)?.family, 'haiku')
assert.equal(resolveAiTarget({ ...suggestEnv, AI_ANTHROPIC_SUGGEST_MODEL_FAMILY: ' ' }, 'suggest')?.family, 'haiku')
assert.equal(resolveAiTarget({ ...suggestEnv, AI_ANTHROPIC_SUGGEST_MODEL_FAMILY: 'claude-sonnet-5-6' }, 'suggest')?.family, 'haiku')
// 考えない設定(none)は haiku だけに送る(ほかの系統は 400 になる)
assert.equal(resolveAiTarget({ ...suggestEnv, AI_ANTHROPIC_EFFORT: 'none' }, 'suggest')?.thinkingDisabled, false)
assert.equal(resolveAiTarget({ ...suggestEnv, AI_ANTHROPIC_EFFORT: 'none' }, 'classify')?.thinkingDisabled, true)
// 設定ファイルは staging と production の両方に書く(named environment は vars を引き継がない)
assert.equal(readFileSync('wrangler.jsonc', 'utf8').match(/"AI_ANTHROPIC_SUGGEST_MODEL_FAMILY": "sonnet"/g)?.length, 2)

// 考える量: low〜max は effort に。none は考えない(thinking: disabled)。知らない値は送らない
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_EFFORT: 'Low' })?.effort, 'low')
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_EFFORT: 'xhigh' })?.effort, 'xhigh')
assert.deepEqual(
  (({ effort, thinkingDisabled }) => ({ effort, thinkingDisabled }))(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_EFFORT: 'none' })!),
  { effort: null, thinkingDisabled: true },
)
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_EFFORT: 'lowest' })?.effort, null)
assert.equal(resolveAiTarget({ ANTHROPIC_API_KEY: 'k', AI_ANTHROPIC_EFFORT: 'lowest' })?.thinkingDisabled, false)

// --- モデルの選び方: 系統(line)が合い、使える(active)ものの中で、いちばん新しく出たもの
const listing = [
  { id: 'claude-opus-5-5', line: 'opus', lifecycle: 'active', created_at: '2026-09-21T00:00:00Z' },
  { id: 'claude-haiku-5-5', line: 'haiku', lifecycle: 'active', created_at: '2026-08-01T00:00:00Z' },
  { id: 'claude-haiku-4-5-20251001', line: 'haiku', lifecycle: 'active', created_at: '2025-10-01T00:00:00Z' },
  { id: 'claude-sonnet-5-5', line: 'sonnet', lifecycle: 'active', created_at: '2026-10-01T00:00:00Z' },
]
assert.equal(pickLatestModel(listing, 'haiku'), 'claude-haiku-5-5')
assert.equal(pickLatestModel(listing, 'sonnet'), 'claude-sonnet-5-5')
// 並びに頼らず出た日で比べる
assert.equal(pickLatestModel([...listing].reverse(), 'haiku'), 'claude-haiku-5-5')
// 新しい版が出たら、コードを変えずにそれを使う
assert.equal(pickLatestModel([{ id: 'claude-haiku-6', line: 'haiku', lifecycle: 'active', created_at: '2027-03-01T00:00:00Z' }, ...listing], 'haiku'), 'claude-haiku-6')
// 新しく使えない(deprecated・retired)版と、系統を持たない版は選ばない。id から系統を推測しない
assert.equal(pickLatestModel([
  { id: 'claude-haiku-9', line: 'haiku', lifecycle: 'deprecated', created_at: '2027-01-01T00:00:00Z' },
  { id: 'claude-haiku-8', line: 'haiku', lifecycle: 'retired', created_at: '2027-01-01T00:00:00Z' },
  { id: 'claude-haiku-7', line: null, lifecycle: 'active', created_at: '2027-01-01T00:00:00Z' },
  ...listing,
], 'haiku'), 'claude-haiku-5-5')
// 出た日が同じなら API の並び(新しい順)の先のもの。出た日が読めないものは古い扱い
assert.equal(pickLatestModel([
  { id: 'claude-haiku-5-5', line: 'haiku', lifecycle: 'active', created_at: '2026-08-01T00:00:00Z' },
  { id: 'claude-haiku-5-5-20260801', line: 'haiku', lifecycle: 'active', created_at: '2026-08-01T00:00:00Z' },
  { id: 'claude-haiku-x', line: 'haiku', lifecycle: 'active', created_at: null },
], 'haiku'), 'claude-haiku-5-5')
assert.equal(pickLatestModel(listing, 'fable'), null)
assert.equal(pickLatestModel([], 'haiku'), null)

// Models API が読めない・系統が見つからないときだけ既定の版に落とす(落とした版は client.ts が短く持つ)
assert.deepEqual(chooseModel(listing, 'haiku'), { model: 'claude-haiku-5-5', fromApi: true })
assert.deepEqual(chooseModel(null, 'haiku'), { model: FALLBACK_MODELS.haiku, fromApi: false })
assert.deepEqual(chooseModel([], 'haiku'), { model: FALLBACK_MODELS.haiku, fromApi: false })
assert.equal(FALLBACK_MODELS.haiku, 'claude-haiku-5-5')
assert.deepEqual(chooseModel(null, 'sonnet'), { model: FALLBACK_MODELS.sonnet, fromApi: false })
// 既定の版を書いていない系統は、読めなければ使わない(黙ってほかの系統で呼ばない)
assert.deepEqual(chooseModel(null, 'opus'), { model: null, fromApi: false })

// --- 応答の読み取り: text の部分だけをつなぐ。先頭に thinking が来ても読める
const base = { model: 'claude-haiku-5-5', stop_details: null }
assert.deepEqual(
  readReply({ ...base, stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' } as { type: string }, { type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] }),
  { ok: true, model: 'claude-haiku-5-5', text: '{"a":1}' },
)
// 断り(HTTP 200 のまま)は失敗。答えた版と分類器の種類を返す
assert.deepEqual(
  readReply({ model: 'claude-haiku-5-5', stop_reason: 'refusal', stop_details: { category: 'general_harms' }, content: [{ type: 'text', text: '{"title":' }] }),
  { ok: false, code: 'REFUSED', model: 'claude-haiku-5-5', category: 'general_harms' },
)
assert.deepEqual(readReply({ ...base, stop_reason: 'refusal', content: [] }), { ok: false, code: 'REFUSED', model: 'claude-haiku-5-5', category: null })
// 出力の上限での打ち切りは失敗(JSON が途中で切れている)
assert.deepEqual(readReply({ ...base, stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"a":1' }] }), { ok: false, code: 'TRUNCATED', model: 'claude-haiku-5-5' })
assert.deepEqual(readReply({ ...base, stop_reason: 'model_context_window_exceeded', content: [] }), { ok: false, code: 'TRUNCATED', model: 'claude-haiku-5-5' })
// ツールを渡していないのに来る止まり方は失敗
assert.deepEqual(readReply({ ...base, stop_reason: 'tool_use', content: [] }), { ok: false, code: 'UNEXPECTED_STOP', model: 'claude-haiku-5-5', stopReason: 'tool_use' })
assert.deepEqual(readReply({ ...base, stop_reason: null, content: [] }), { ok: false, code: 'UNEXPECTED_STOP', model: 'claude-haiku-5-5', stopReason: null })

// --- 答えの形: オブジェクトはすべて required、additionalProperties: false(構造化出力の決まり)
assert.deepEqual(strictObject({ a: { type: 'string' }, b: { type: 'boolean' } }), {
  type: 'object', properties: { a: { type: 'string' }, b: { type: 'boolean' } }, required: ['a', 'b'], additionalProperties: false,
})

// --- JSON の取り出し
assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 })
assert.deepEqual(parseJsonObject('```json\n{"a":1}\n```'), { a: 1 })
assert.deepEqual(parseJsonObject('はい。\n{"a":{"b":2}}\n以上です'), { a: { b: 2 } })
assert.equal(parseJsonObject('[1,2]'), null)
assert.equal(parseJsonObject('{"a":'), null)
assert.equal(parseJsonObject(''), null)

// --- 公式 SDK を import するのは src/lib/ai/client.ts だけ(AGENTS.md)。ほかの会社の SDK も入れない
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|mts)$/.test(name) ? [path] : []
  })
}
const root = process.cwd()
const importers = [...sourceFiles(join(root, 'src')), ...sourceFiles(join(root, 'worker'))]
  .filter((f) => /from\s+['"]@anthropic-ai\/sdk|import\(\s*['"]@anthropic-ai\/sdk/.test(readFileSync(f, 'utf8')))
  .map((f) => relative(root, f))
assert.deepEqual(importers, ['src/lib/ai/client.ts'])
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
assert.ok(
  ![...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})].some((d) => /^(openai|@google\/genai|@google\/generative-ai|@ai-sdk\/)/.test(d)),
  'ほかの会社の SDK を入れない',
)
// 埋め込みも OpenAI に送らない(#198 の 5 で Workers AI に移した)。アプリ・Worker・スクリプトに OpenAI の宛先と鍵を書かない
const openAiUsers = [...sourceFiles(join(root, 'src')), ...sourceFiles(join(root, 'worker')), ...sourceFiles(join(root, 'scripts'))]
  .filter((f) => !relative(root, f).startsWith(join('scripts', 'tests')))
  .filter((f) => /api\.openai\.com|OPENAI_API_KEY/.test(readFileSync(f, 'utf8')))
  .map((f) => relative(root, f))
assert.deepEqual(openAiUsers, [])

console.log('aiConfig: ok')
