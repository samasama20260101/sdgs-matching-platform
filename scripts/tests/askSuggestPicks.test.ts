// 提案の答えの聞き直し(#193)。空の答えと崩れた答えを 1 回だけ聞き直し、空のあとに決まりの並びへ落とさない
import assert from 'node:assert/strict'
import { askSuggestPicks, SUGGEST_RETRY_MIN_MS } from '../../src/lib/ai/askSuggestPicks'
import type { GenerateJsonResult } from '../../src/lib/ai/client'

const answer = (json: Record<string, unknown>) => ({ ok: true, json }) as unknown as GenerateJsonResult
const failure = (code: string) => ({ ok: false, code }) as unknown as GenerateJsonResult
const good = answer({ picks: [{ id: 'c1', reason: '地域の困りごとの窓口です。' }], drop: [] })
const empty = answer({ picks: [], drop: [] })
const allDropped = answer({ picks: [{ id: 'c1', reason: '地域の困りごとの窓口です。' }], drop: ['c1'] })
const broken = answer({ picks: [{ id: 'c9', reason: '候補にない番号です。' }], drop: [] })

// 1 回の答えに msEach かかるとして流し、選ばれた id と聞いた回数を返す
async function run(replies: GenerateJsonResult[], msEach = 5_000) {
  let clock = 0
  let calls = 0
  const picks = await askSuggestPicks(async () => { clock += msEach; return replies[calls++]! }, ['a'], 20_000, () => clock)
  return { ids: picks?.map((p) => p.id) ?? null, calls }
}

async function main() {
  const { warn, error } = console
  console.warn = console.error = () => {}
  try {
    assert.deepEqual(await run([good]), { ids: ['a'], calls: 1 })
    // 空の答え(自分で全部外した答えも)は聞き直し、出ればそれを使う
    assert.deepEqual(await run([empty, good]), { ids: ['a'], calls: 2 })
    assert.deepEqual(await run([allDropped, good]), { ids: ['a'], calls: 2 })
    // 聞き直しても空・崩れた・失敗なら 0 件のまま。null(決まりの並び)にしない
    assert.deepEqual(await run([empty, empty]), { ids: [], calls: 2 })
    assert.deepEqual(await run([empty, broken]), { ids: [], calls: 2 })
    assert.deepEqual(await run([empty, failure('REQUEST_FAILED')]), { ids: [], calls: 2 })
    // 崩れた答えは今までどおり: 1 回だけ聞き直し、だめなら決まりの並び
    assert.deepEqual(await run([broken, good]), { ids: ['a'], calls: 2 })
    assert.deepEqual(await run([broken, broken]), { ids: null, calls: 2 })
    assert.deepEqual(await run([failure('INVALID_JSON'), empty]), { ids: [], calls: 2 })
    // AI が使えない失敗は聞き直さない
    assert.deepEqual(await run([failure('REQUEST_FAILED')]), { ids: null, calls: 1 })
    // 残り時間が足りなければ聞き直さない
    const slow = 20_000 - SUGGEST_RETRY_MIN_MS + 1
    assert.deepEqual(await run([empty], slow), { ids: [], calls: 1 })
    assert.deepEqual(await run([broken], slow), { ids: null, calls: 1 })
  } finally {
    Object.assign(console, { warn, error })
  }
  console.log('askSuggestPicks: ok')
}
void main()
