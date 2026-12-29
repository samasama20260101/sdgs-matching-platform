// 画面の HTML に書く絶対 URL の住所(src/lib/appOrigin.ts)。実際の HTML は scripts/check-built-pages.mjs が、ビルドのあとに見る。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { appOrigin, PRODUCTION_ORIGIN } from '../../src/lib/appOrigin'

const STAGING = 'https://samasama-app-staging.samasama.workers.dev'

test('APP_ORIGIN の住所になる。ない・読めない・https でないときは本番の住所', () => {
  assert.equal(appOrigin({ APP_ORIGIN: STAGING }), STAGING)
  assert.equal(appOrigin({ APP_ORIGIN: ` ${STAGING}/ \n` }), STAGING)
  for (const value of [undefined, '', 'app.samasama.site', 'http://localhost:3000']) assert.equal(appOrigin({ APP_ORIGIN: value }), PRODUCTION_ORIGIN, String(value))
})

test('wrangler.jsonc の住所は、Staging と本番で決まった値', () => {
  const [staging, production] = readFileSync('wrangler.jsonc', 'utf8').split('"production": {')
  assert.ok(staging.includes(`"APP_ORIGIN": "${STAGING}"`))
  assert.ok(production.includes(`"APP_ORIGIN": "${PRODUCTION_ORIGIN}"`))
})
