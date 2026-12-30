// 短い文字の字間(#219)。実行: npm run test:units
import assert from 'node:assert/strict'
import { labelSpacing } from '../../src/lib/domain/labelSpacing'

assert.equal(labelSpacing('届ける'), 'tracking-few')
assert.equal(labelSpacing('会社として相談する'), 'tracking-some')
assert.equal(labelSpacing('12345678'), 'tracking-few')
assert.equal(labelSpacing('123456789'), 'tracking-some')
assert.equal(labelSpacing('123456789012'), 'tracking-some')
// 文章は広げない
assert.equal(labelSpacing('1234567890123'), '')
assert.equal(labelSpacing('運営が面談して承認した支援団体です。'), '')
assert.equal(labelSpacing('  '), '')
console.log('labelSpacing: ok')
