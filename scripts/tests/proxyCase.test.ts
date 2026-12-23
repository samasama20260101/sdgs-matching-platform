// 代理の登録の入力(#229: 本人の地域と、書いている言語を受ける)。実行: npm run test:units
import assert from 'node:assert/strict'
import { proxyCaseSchema } from '../../src/lib/validation/proxy'

const base = { face: 'org:o-1', displayName: ' はな ', isMinor: false, country: 'JP', words: '家賃を払えない', locale: 'ja', consent: true }
const ok = (over: Record<string, unknown> = {}) => proxyCaseSchema.safeParse({ ...base, ...over }).success

const parsed = proxyCaseSchema.parse({ ...base, regionCode: 'JP-43', municipalityCode: '431010', locale: 'es' })
assert.equal(parsed.displayName, 'はな')
assert.deepEqual([parsed.country, parsed.regionCode, parsed.municipalityCode, parsed.locale], ['JP', 'JP-43', '431010', 'es'])

// 都道府県と市区町村は、本人に聞けないことがあるので任意。国は要る
assert.ok(ok())
assert.ok(ok({ regionCode: null, municipalityCode: null }))
assert.ok(!ok({ country: '' }))
assert.ok(!ok({ country: 'ZZ' }))
// 市区町村は団体コードだけ(番地まで書けないように。#173)
assert.ok(!ok({ regionCode: 'JP-43', municipalityCode: '熊本市中央区' }))
// 言語は画面に出している 3 つだけ。送られてこないときに日本語と決めつけない
assert.ok(ok({ locale: 'en' }))
for (const locale of ['zh', 'fr', '', undefined]) assert.ok(!ok({ locale }), String(locale))
assert.ok(!ok({ consent: false }))
console.log('proxyCase: ok')
