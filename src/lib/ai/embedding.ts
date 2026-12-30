// 埋め込み(支援団体の提案の候補を相談の意味で引く、#148)の決まり(純粋関数。テストする)。
// 埋め込みは Cloudflare Workers AI の bge-m3(#198、2026-12-09 岡本さん)。アプリは Worker の AI binding(src/lib/ai/client.ts)で、
// 掲載台帳の行は scripts/embed-directory-entries.mts が REST で作る。どちらもここで入力を分け、答えを読む。
// アプリ(client.ts)と台帳のスクリプト(tsx が CommonJS として読む)の両方から読むので、src のほかのファイルを import しない。
//
// Workers AI の bge-m3 の形(developers.cloudflare.com/workers-ai/models/bge-m3/ の入力と出力のスキーマ、2026-12-10 に確かめた):
// - 入力は { text: string | string[] }。配列は 100 件まで(maxItems)。空の文は送れない(minLength 1)
// - 出力は { shape: [件数, 次元], data: number[][], pooling }。REST はこれを { result, success, errors, messages } で包む
// 外から来る答えなので、形は zod で確かめてから使う
import { z } from 'zod'

// 1 つのベクトルの次元。DB の列 directory_entries.consult_embedding の vector(1024)(migrations/v2_23)と同じ数にする。
// モデルを替えて次元が変わるときは、移行で列を作り直し、ここも直す(単体テストが移行の SQL と突き合わせる)
export const EMBEDDING_DIMENSIONS = 1024
// 1 回に送る文の数の上限(bge-m3 の text の配列の maxItems)
export const EMBEDDING_BATCH_MAX = 100

// 文の並びを、1 回に送れる数ずつに分ける(順番は変えない)
export function splitIntoBatches<T>(items: readonly T[], size: number = EMBEDDING_BATCH_MAX): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error(`batch size must be a positive integer: ${size}`)
  const batches: T[][] = []
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size))
  return batches
}

export type EmbeddingOutputResult = { ok: true; vectors: number[][] } | { ok: false; reason: string }

// bge-m3 の出力のうち使うところ(z.number() は NaN と無限大を通さない)
const embeddingOutputSchema = z.object({
  data: z.array(z.array(z.number())),
  shape: z.array(z.number()).optional(),
})

// Workers AI の答え(binding の戻り値、REST なら result の中身)からベクトルを取り出す。
// 送った文の数と同じ数が、決まった次元の数の並びで返ってきたときだけ使う(違えば検索に使わない。DB も次元の違うベクトルを断る)
export function readEmbeddingOutput(output: unknown, expectedCount: number, dimensions: number = EMBEDDING_DIMENSIONS): EmbeddingOutputResult {
  const parsed = embeddingOutputSchema.safeParse(output)
  if (!parsed.success) return { ok: false, reason: 'unexpected output shape' }
  const { data, shape } = parsed.data
  if (data.length !== expectedCount) return { ok: false, reason: `expected ${expectedCount} vectors, got ${data.length}` }
  if (shape && (shape[0] !== expectedCount || shape[1] !== dimensions)) return { ok: false, reason: `unexpected shape [${shape.join(', ')}]` }
  const wrong = data.find((v) => v.length !== dimensions)
  if (wrong) return { ok: false, reason: `expected ${dimensions} dimensions, got ${wrong.length}` }
  return { ok: true, vectors: data }
}

export type WorkersAiRestResult = { ok: true; result: unknown } | { ok: false; reason: string }

// REST の包み(Cloudflare API の共通の形)
const restEnvelopeSchema = z.object({
  success: z.boolean(),
  result: z.unknown().optional(),
  errors: z.array(z.object({ code: z.union([z.number(), z.string()]).optional(), message: z.string().optional() })).optional(),
})

// Workers AI の REST(POST /accounts/{id}/ai/run/{model})の包みを外す。success が true のときだけ result を返す
export function unwrapWorkersAiRest(body: unknown): WorkersAiRestResult {
  const parsed = restEnvelopeSchema.safeParse(body)
  if (!parsed.success) return { ok: false, reason: 'unexpected response shape' }
  const { success, result, errors } = parsed.data
  if (success && result !== undefined && result !== null) return { ok: true, result }
  const messages = (errors ?? []).map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).filter(Boolean)
  return { ok: false, reason: messages.length > 0 ? messages.join('; ') : 'success is not true' }
}

// 掲載台帳の行で埋め込む文: 名前と相談の受け方の要約
export function directoryEmbeddingText(name: string, consultSummary: string): string {
  return `${name}\n${consultSummary}`
}

// 埋め込みの指紋(directory_entries.consult_embedding_hash)。モデルと文の sha256。
// スクリプトは指紋が変わった行だけを作り直すので、モデルを替えると全件が作り直しになる
export async function embeddingFingerprint(model: string, text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${model}\n${text}`))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
