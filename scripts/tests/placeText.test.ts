// 「マイページ」に出す住んでいる所: 選んだ所まで出す。実行: npm run test:units
import assert from 'node:assert/strict'
import { placeText } from '../../src/lib/domain/placeText'

const tokyo = { local: '東京都', en: 'Tokyo' }
// 都道府県だけを選んだ人に、国だけを出さない
assert.equal(placeText({ country: 'JP', regionName: tokyo, municipalityName: null }, 'ja'), '日本 東京都')
assert.equal(placeText({ country: 'JP', regionName: tokyo, municipalityName: null }, 'en'), 'Japan Tokyo')
assert.equal(placeText({ country: 'JP', regionName: tokyo, municipalityName: '千代田区' }, 'ja'), '日本 東京都 千代田区')
assert.equal(placeText({ country: 'MX', regionName: { local: 'Jalisco', en: null }, municipalityName: null }, 'es'), 'México Jalisco')
assert.equal(placeText({ country: 'JP', regionName: null, municipalityName: null }, 'ja'), '日本')

console.log('placeText: ok')
