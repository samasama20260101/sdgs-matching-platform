// 埋め込み(#148)を Cloudflare Workers AI の bge-m3 で作る決まり(#198 の 5)。実行: npm run test:units
// 外部の API は呼ばない(Workers AI の答えは、ここで作った形を渡す)
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveEmbeddingModel } from '../../src/lib/ai/config'
import {
  EMBEDDING_BATCH_MAX,
  EMBEDDING_DIMENSIONS,
  directoryEmbeddingText,
  embeddingFingerprint,
  readEmbeddingOutput,
  splitIntoBatches,
  unwrapWorkersAiRest,
} from '../../src/lib/ai/embedding'

async function main() {
  // --- モデル: Workers AI のモデル(@cf/作者/名前)だけ。書いていない・OpenAI の名前が残っていれば使わない(指標の重なりだけで引く)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '@cf/baai/bge-m3' }), '@cf/baai/bge-m3')
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '  @cf/baai/bge-m3 ' }), '@cf/baai/bge-m3')
  assert.equal(resolveEmbeddingModel({}), null)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '' }), null)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: 'text-embedding-3-small' }), null)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '@cf/baai/bge-m3/../x' }), null)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '@cf/../x' }), null)
  assert.equal(resolveEmbeddingModel({ AI_EMBEDDING_MODEL: '@cf/pfnet/plamo-embedding-1b' }), '@cf/pfnet/plamo-embedding-1b')
  // 鍵は要らない(binding で呼ぶ)。OpenAI の鍵があっても関係しない
  assert.equal(resolveEmbeddingModel({ OPENAI_API_KEY: 'o' }), null)

  // --- 入力の分け方: 1 回に 100 件まで、順番を変えない
  assert.equal(EMBEDDING_BATCH_MAX, 100)
  assert.deepEqual(splitIntoBatches([]), [])
  assert.deepEqual(splitIntoBatches(['a']), [['a']])
  const many = Array.from({ length: 250 }, (_, i) => `t${i}`)
  const batches = splitIntoBatches(many)
  assert.deepEqual(batches.map((b) => b.length), [100, 100, 50])
  assert.deepEqual(batches.flat(), many)
  assert.deepEqual(splitIntoBatches(Array.from({ length: 100 }, (_, i) => i)).map((b) => b.length), [100])
  assert.deepEqual(splitIntoBatches([1, 2, 3], 2), [[1, 2], [3]])
  assert.throws(() => splitIntoBatches([1], 0))

  // --- 答えの読み取り(binding の戻り値・REST の result の中身): { shape: [件数, 1024], data, pooling }
  const vec = (seed: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => Math.sin(seed + i))
  const two = { shape: [2, EMBEDDING_DIMENSIONS], data: [vec(1), vec(2)], pooling: 'cls' }
  assert.deepEqual(readEmbeddingOutput(two, 2), { ok: true, vectors: [vec(1), vec(2)] })
  // shape が無くても data が合えば使う
  assert.deepEqual(readEmbeddingOutput({ data: [vec(3)] }, 1), { ok: true, vectors: [vec(3)] })
  // 数が合わない・次元が違う(前のモデルの 1536 次元など)・shape が食い違う・数でない値は使わない
  assert.equal(readEmbeddingOutput(two, 3).ok, false)
  assert.equal(readEmbeddingOutput({ data: [Array.from({ length: 1536 }, () => 0.1)] }, 1).ok, false)
  assert.equal(readEmbeddingOutput({ shape: [1, 768], data: [vec(1)] }, 1).ok, false)
  assert.equal(readEmbeddingOutput({ data: [[...vec(1).slice(1), Number.NaN]] }, 1).ok, false)
  assert.equal(readEmbeddingOutput({ data: [[...vec(1).slice(1), '0.1']] }, 1).ok, false)
  // 非同期の受付(request_id だけ)・ほかの形・空は使わない
  assert.equal(readEmbeddingOutput({ request_id: 'r' }, 1).ok, false)
  assert.equal(readEmbeddingOutput({ response: [[0.1]] }, 1).ok, false)
  assert.equal(readEmbeddingOutput(null, 1).ok, false)
  assert.equal(readEmbeddingOutput('x', 1).ok, false)
  // 何も送らなければ空で通る
  assert.deepEqual(readEmbeddingOutput({ shape: [0, EMBEDDING_DIMENSIONS], data: [] }, 0), { ok: true, vectors: [] })

  // --- REST の包み: success が true のときだけ result を使う。失敗は errors の中身を返す
  assert.deepEqual(unwrapWorkersAiRest({ result: two, success: true, errors: [], messages: [] }), { ok: true, result: two })
  assert.deepEqual(
    unwrapWorkersAiRest({ result: null, success: false, errors: [{ code: 10000, message: 'Authentication error' }], messages: [] }),
    { ok: false, reason: '10000 Authentication error' },
  )
  assert.deepEqual(unwrapWorkersAiRest({ success: false, errors: [] }), { ok: false, reason: 'success is not true' })
  assert.deepEqual(unwrapWorkersAiRest({ success: true, result: null }), { ok: false, reason: 'success is not true' })
  assert.equal(unwrapWorkersAiRest(null).ok, false)
  assert.equal(unwrapWorkersAiRest('<html>').ok, false)

  // --- 掲載台帳の行で埋め込む文と指紋。指紋は sha256(モデル + 改行 + 文) で、OpenAI の頃と同じ作り。モデルが替われば全件が変わる
  assert.equal(directoryEmbeddingText('こども食堂A', '電話で相談を受ける'), 'こども食堂A\n電話で相談を受ける')
  const text = directoryEmbeddingText('こども食堂A', '電話で相談を受ける')
  assert.equal(await embeddingFingerprint('@cf/baai/bge-m3', text), createHash('sha256').update(`@cf/baai/bge-m3\n${text}`).digest('hex'))
  assert.match(await embeddingFingerprint('@cf/baai/bge-m3', text), /^[0-9a-f]{64}$/)
  assert.notEqual(await embeddingFingerprint('@cf/baai/bge-m3', text), await embeddingFingerprint('text-embedding-3-small', text))
  assert.notEqual(await embeddingFingerprint('@cf/baai/bge-m3', text), await embeddingFingerprint('@cf/baai/bge-m3', `${text}。`))

  // --- 次元は DB の列と同じ数(migrations/v2_23 の vector(1024) と、検索の関数の次元の確かめ)
  assert.equal(EMBEDDING_DIMENSIONS, 1024)
  const sql = readFileSync(join(process.cwd(), 'migrations/v2_23_consult_embedding_bge_m3.sql'), 'utf8')
  assert.ok(sql.includes(`ADD COLUMN consult_embedding extensions.vector(${EMBEDDING_DIMENSIONS})`), '列の次元')
  assert.ok(sql.includes(`atttypmod = ${EMBEDDING_DIMENSIONS}`), '作り直すかの判定の次元')
  assert.ok(sql.includes(`vector_dims(p_embedding) = ${EMBEDDING_DIMENSIONS}`), '検索の関数の次元')

  // --- Worker の設定: named environment は binding を引き継がないので、staging と production の両方に AI の binding とモデルを書く
  const wrangler = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8')
  assert.equal(wrangler.match(/"ai":\s*\{\s*"binding":\s*"AI"\s*\}/g)?.length, 2, 'staging と production の ai の binding')
  const models = [...wrangler.matchAll(/"AI_EMBEDDING_MODEL":\s*"([^"]*)"/g)].map((m) => m[1])
  assert.deepEqual(models, ['@cf/baai/bge-m3', '@cf/baai/bge-m3'])

  console.log('embedding: ok')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
