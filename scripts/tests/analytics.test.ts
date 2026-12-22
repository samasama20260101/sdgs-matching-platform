// Google アナリティクスに送る画面(#187)。実行: npm run test:units
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { analyticsReferrer, isAnalyticsPath } from '../../src/lib/domain/analytics'

for (const p of ['/', '/en', '/es', '/story', '/learn', '/news', '/news/', '/news/abc', '/en/news/abc', '/namia', '/es/trial', '/contact']) {
  assert.equal(isAnalyticsPath(p), true, p)
}

// 送る画面をすべて書き出して固定する。画面を足しても、ここに書かないかぎり送らない
const app = join(process.cwd(), 'src/app/[locale]')
const pages = readdirSync(app, { recursive: true, encoding: 'utf8' })
  .filter((f) => f === 'page.tsx' || f.endsWith('/page.tsx'))
  .map((f) => `/${f.replace(/\/?page\.tsx$/, '').replace(/\([^)]+\)\//g, '').replace(/\[[^\]]+\]/g, 'x1')}`)
assert.ok(pages.length > 40, '画面の一覧が読めていない')
assert.deepEqual(pages.filter((p) => isAnalyticsPath(p)).sort(), ['/', '/contact', '/learn', '/namia', '/news', '/news/x1', '/story', '/trial'])

// 送らない画面のアドレスは「前に見ていたページ」としても送らない
const origin = 'https://example.com'
assert.equal(analyticsReferrer(`${origin}/consult/new`, origin), '')
assert.equal(analyticsReferrer(`${origin}/en/cases/123`, origin), '')
assert.equal(analyticsReferrer(`${origin}/news`, origin), `${origin}/news`)
assert.equal(analyticsReferrer('https://www.google.com/', origin), 'https://www.google.com/')
assert.equal(analyticsReferrer('', origin), '')
assert.equal(analyticsReferrer('壊れた値', origin), '')

// 読み込む所は 1 か所だけ(決まりを通らない読み込みを足さない)
const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const loaders = files.filter((f) => /googletagmanager|@next\/third-parties/.test(readFileSync(join(process.cwd(), 'src', f), 'utf8')))
assert.deepEqual(loaders, ['lib/client/analytics.ts'])
console.log('analytics: ok')
