// 掲載台帳の取り込みで、行の公開の状態をどうするか(#193)。実行: npm run test:units
import assert from 'node:assert/strict'
import { visibilityAfterImport } from '../../src/lib/domain/directoryImport'

const row = (visibility: string, claimStatus = 'UNCLAIMED') => ({ visibility, claimStatus })

// 新しい行は DB の既定(PUBLIC)に任せる。公開できない新しい行はそもそも取り込まない
assert.equal(visibilityAfterImport(undefined, true), null)
assert.equal(visibilityAfterImport(undefined, false), null)

// 公開できなくなった行は取り下げる(名寄せで組の key でなくなった窓口の行の墓標など。12-11 に Staging で 49 行が提案の候補に残っていた)
assert.equal(visibilityAfterImport(row('PUBLIC'), false), 'WITHDRAWN')
assert.equal(visibilityAfterImport(row('PUBLIC', 'NOT_APPLICABLE'), false), 'WITHDRAWN')
assert.equal(visibilityAfterImport(row('WITHDRAWN'), false), null)

// また公開できるようになれば戻す。公開のままなら変えない
assert.equal(visibilityAfterImport(row('WITHDRAWN'), true), 'PUBLIC')
assert.equal(visibilityAfterImport(row('PUBLIC'), true), null)

// 掲載停止(人が決めた HIDDEN)は、公開できてもできなくても取り込みで変えない
assert.equal(visibilityAfterImport(row('HIDDEN'), true), null)
assert.equal(visibilityAfterImport(row('HIDDEN'), false), null)

// 支援団体と結んだ行は取り下げない(人が扱う行)。取り下げてあった行が結ばれていて公開できるようになれば戻す
assert.equal(visibilityAfterImport(row('PUBLIC', 'CLAIMED'), false), null)
assert.equal(visibilityAfterImport(row('WITHDRAWN', 'CLAIMED'), true), 'PUBLIC')

console.log('directoryImport: ok')
