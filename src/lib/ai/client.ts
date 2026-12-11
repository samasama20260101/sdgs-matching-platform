import 'server-only'

// AI を呼ぶ唯一の入口。提供元は Anthropic だけで(#198)、公式 SDK(@anthropic-ai/sdk)を import するのはこのファイルだけ。
// 鍵・モデルの系統・考える量は src/lib/ai/config.ts が環境変数から決め、使う版は Models API からその系統の最新を選ぶ。
// ここは指示文(system)と読む対象(user)を渡して JSON を受け取るだけで、相談文の個人情報を伏せる(maskPii)・囲む(fenceConsultation)のは
// プロンプトを組む側の責任。AI にはツールも DB の権限も渡さない。
// 失敗(鍵がない・時間切れ・断り・出力の上限での打ち切り・壊れた応答)は ok: false で返し、呼ぶ側が用途ごとの失敗の動きに乗せる。
// SDK の呼び直しは切り(maxRetries: 0)、待ち時間は呼ぶごとに渡す(分類 15 秒・応答のあとの処理は Workers の 30 秒の打ち切りに収める)
import Anthropic from '@anthropic-ai/sdk'
import { chooseModel, resolveAiTarget, resolveEmbeddingTarget, type AiTarget, type AiTask } from '@/lib/ai/config'
import { parseJsonObject } from '@/lib/ai/json'
import { readReply } from '@/lib/ai/reply'
import type { AiPrompt, JsonSchema } from '@/lib/ai/schema'

// 待ち時間を書かなかったときの上限(訳・お知らせの下書き)
const DEFAULT_TIMEOUT_MS = 45_000
// Models API を待つ上限。用途の待ち時間の中から使う
const MODEL_LOOKUP_TIMEOUT_MS = 3_000
// 選んだ版を isolate の中で持つ長さ。Models API で選べたら 1 時間、読めずに既定の版に落としたら 5 分で読み直す。
// 持つのは版の名前(文字列)だけで、読みかけの Promise は持たない(Workers は別のリクエストの I/O を待てない)
const MODEL_TTL_MS = 60 * 60_000
const FALLBACK_MODEL_TTL_MS = 5 * 60_000

let modelCache: { family: string; model: string; expiresAt: number } | null = null

export type GenerateJsonOptions = {
  // 答えの JSON の形(output_config.format の json_schema)
  schema: JsonSchema
  // 出力の上限。考える分も含むので余裕をもって用途ごとに決める
  maxTokens: number
  // 待つ時間の上限(ミリ秒)。モデルを選ぶ時間も含む。書いていなければ 45 秒
  timeoutMs?: number
}

export type GenerateJsonFailureCode = 'NOT_CONFIGURED' | 'REQUEST_FAILED' | 'INVALID_JSON' | 'REFUSED' | 'TRUNCATED'

export type GenerateJsonResult =
  | { ok: true; json: Record<string, unknown>; provider: AiTarget['provider']; model: string }
  // 断り(REFUSED)のときは、断ったモデルと分類器の種類(category)も返す
  | { ok: false; code: GenerateJsonFailureCode; provider?: AiTarget['provider']; model?: string; category?: string | null }

export function isAiConfigured(): boolean {
  return resolveAiTarget(process.env) !== null
}

export async function generateJson(task: AiTask, prompt: AiPrompt, options: GenerateJsonOptions): Promise<GenerateJsonResult> {
  const target = resolveAiTarget(process.env)
  if (!target) return { ok: false, code: 'NOT_CONFIGURED' }
  const startedAt = Date.now()
  const deadline = startedAt + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const client = new Anthropic({ apiKey: target.apiKey, maxRetries: 0 })

  const model = await modelFor(client, target, deadline)
  if (!model) {
    console.error(`[ai] ${task}: no model for family "${target.family}"`)
    return { ok: false, code: 'NOT_CONFIGURED' }
  }
  const remaining = deadline - Date.now()
  if (remaining <= 0) return { ok: false, code: 'REQUEST_FAILED' }

  let message: Anthropic.Message
  try {
    message = await client.messages.create(
      {
        model,
        max_tokens: options.maxTokens,
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user }],
        output_config: { format: { type: 'json_schema', schema: options.schema }, ...(target.effort ? { effort: target.effort } : {}) },
        ...(target.thinkingDisabled ? { thinking: { type: 'disabled' as const } } : {}),
      },
      { timeout: remaining },
    )
  } catch (error) {
    console.error(`[ai] ${task} ${model} request failed: ${describeError(error)}`)
    return { ok: false, code: 'REQUEST_FAILED', provider: target.provider, model }
  }

  // 答えたモデルの版を記録に残す(呼ぶ側は provider と model を DB の記録に書く。書く所のない用途はこのログで追う)
  const reply = readReply(message)
  const usage = `ms=${Date.now() - startedAt} in=${message.usage.input_tokens} out=${message.usage.output_tokens}`
  if (!reply.ok) {
    if (reply.code === 'REFUSED') {
      console.warn(`[ai] ${task} refused by ${reply.model} (category ${reply.category ?? 'none'}) ${usage}`)
      return { ok: false, code: 'REFUSED', provider: target.provider, model: reply.model, category: reply.category }
    }
    if (reply.code === 'TRUNCATED') {
      console.error(`[ai] ${task} truncated by ${reply.model} (max_tokens ${options.maxTokens}) ${usage}`)
      return { ok: false, code: 'TRUNCATED', provider: target.provider, model: reply.model }
    }
    console.error(`[ai] ${task} stopped by ${reply.model} (${reply.stopReason ?? 'null'}) ${usage}`)
    return { ok: false, code: 'REQUEST_FAILED', provider: target.provider, model: reply.model }
  }

  const json = parseJsonObject(reply.text)
  if (!json) {
    console.error(`[ai] ${task} ${reply.model} returned non-JSON (${reply.text.length} chars) ${usage}`)
    return { ok: false, code: 'INVALID_JSON', provider: target.provider, model: reply.model }
  }
  console.log(`[ai] ${task} ok ${reply.model} ${usage}`)
  return { ok: true, json, provider: target.provider, model: reply.model }
}

// 系統の最新の版。Models API で選べたら 1 時間持つ。読めない・時間がないときは既定の版(config.ts の FALLBACK_MODELS)に落とす
async function modelFor(client: Anthropic, target: AiTarget, deadline: number): Promise<string | null> {
  const now = Date.now()
  if (modelCache && modelCache.family === target.family && modelCache.expiresAt > now) return modelCache.model
  const lookupTimeout = Math.min(MODEL_LOOKUP_TIMEOUT_MS, deadline - now)
  // 待ち時間が残っていなければ読まずに既定の版を使い、持たない(次の呼び出しで読む)
  if (lookupTimeout <= 0) return chooseModel(null, target.family).model
  let listing: Anthropic.ModelInfo[] | null = null
  try {
    const page = await client.models.list({ limit: 1000, lifecycle: ['active'] }, { timeout: lookupTimeout })
    listing = page.data
  } catch (error) {
    console.error(`[ai] models list failed; using the fallback model: ${describeError(error)}`)
  }
  const { model, fromApi } = chooseModel(listing, target.family)
  if (listing && !fromApi) console.error(`[ai] no active model in family "${target.family}"; using the fallback model`)
  if (model) modelCache = { family: target.family, model, expiresAt: Date.now() + (fromApi ? MODEL_TTL_MS : FALLBACK_MODEL_TTL_MS) }
  return model
}

// ログに残す失敗の中身(相談文は入らない。API の誤りの文と HTTP の状態だけ)
function describeError(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `${error.constructor.name} ${error.message}`
  return error instanceof Error ? `${error.name} ${error.message}` : String(error)
}

export type EmbeddingsResult =
  | { ok: true; vectors: number[][]; model: string }
  | { ok: false; code: 'NOT_CONFIGURED' | 'REQUEST_FAILED' | 'INVALID_SHAPE' }

export function isEmbeddingConfigured(): boolean {
  return resolveEmbeddingTarget(process.env) !== null
}

// 文の埋め込み(#148)。相談文を渡すときは maskPii で伏せてから(AGENTS.md)。まだ OpenAI(#198 の 5 で Workers AI に移す)。
// model は頼んだモデル(保存したベクトルと同じモデルで検索するため、答えた版ではなく頼んだ名前で比べる)
export async function generateEmbeddings(texts: string[], options: { timeoutMs?: number } = {}): Promise<EmbeddingsResult> {
  const target = resolveEmbeddingTarget(process.env)
  if (!target) return { ok: false, code: 'NOT_CONFIGURED' }
  if (texts.length === 0) return { ok: true, vectors: [], model: target.model }
  try {
    const response = await fetch(`${target.baseUrl}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify({ model: target.model, input: texts }),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as { data?: { index?: number; embedding?: number[] }[] }
    const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    if (rows.length !== texts.length || rows.some((r) => !Array.isArray(r.embedding))) return { ok: false, code: 'INVALID_SHAPE' }
    return { ok: true, vectors: rows.map((r) => r.embedding as number[]), model: target.model }
  } catch (error) {
    console.error('[ai] embeddings request failed:', error instanceof Error ? error.message : error)
    return { ok: false, code: 'REQUEST_FAILED' }
  }
}
