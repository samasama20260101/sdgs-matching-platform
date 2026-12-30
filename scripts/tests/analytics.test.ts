// Google アナリティクスに送る画面(#187)。実行: npm run test:units
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startAnalytics } from '../../src/lib/client/analytics'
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

// 読み込むのは本番のアドレスで開いたときだけ。手元・Staging・切り替えの前に確かめるアドレスでは、タグも送る列も作らない
const appended: string[] = []
const page = (url: string) => {
  const location = new URL(url)
  const window = { location } as { location: URL; dataLayer?: unknown[] }
  Object.assign(globalThis, { window, document: { referrer: '', createElement: () => ({ src: '' }), head: { appendChild: (s: { src: string }) => appended.push(s.src) } } })
  startAnalytics()
  return window
}
for (const url of ['http://localhost:3000/', 'https://samasama-app-staging.samasama.workers.dev/', 'https://samasama-app-production.samasama.workers.dev/', 'https://sdgs-matching-platform-git-dev-samasama.vercel.app/', 'https://app.samasama.site.example.com/']) {
  assert.equal(page(url).dataLayer, undefined, url)
  assert.deepEqual(appended, [], url)
}
assert.equal(page('https://app.samasama.site/').dataLayer?.length, 2)
assert.deepEqual(appended, ['https://www.googletagmanager.com/gtag/js?id=G-8S5GP8P7EZ'])
// 本番のアドレスは、DNS を Vercel から Workers に替える前もあとも同じ(docs/operations.md §5.6)
const workers = readFileSync(join(process.cwd(), 'wrangler.jsonc'), 'utf8').split('"production": {')[1]
assert.match(workers, /"pattern": "app\.samasama\.site\/\*"/)
console.log('analytics: ok')
