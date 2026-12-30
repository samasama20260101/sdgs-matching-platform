// ビルドしたアプリを本番と同じ設定で動かし、返ってきた HTML を見る。使い方: npm run build(か build:cf)のあとに npm run check:pages
//   1. 共有したときの画像などの住所が、APP_ORIGIN のとおり(本番・Staging)。HTML に localhost が 1 つも出ない
//   2. 無い URL と、DEV_PASSWORD のない環境の /dev-login は、その言語の「ページが見つかりません」で 404
//   3. v1 だけの URL は、v2 の画面へ 307
// ページはほとんどが開かれるたびに作られるので、.next の中の HTML を探すだけでは足りない。DB を読むページは見ない(CI に DB がないため)
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'

const PAGES = ['/', '/en', '/es', '/start', '/trial', '/en/trial', '/trial/suggestions', '/terms', '/privacy', '/story', '/contact', '/maintenance', '/es/namia']
const ORIGINS = ['https://app.samasama.site', 'https://samasama-app-staging.samasama.workers.dev']
const notFoundTitle = (locale) => JSON.parse(readFileSync(join('messages', locale, 'common.json'), 'utf8')).trouble.notFound.title

const problems = []
const expect = (ok, what) => { if (!ok) problems.push(what) }

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)) })
})
// Host を本物の住所にする(fetch では変えられない)
const request = (port, host, path) => new Promise((resolve, reject) => {
  get({ port, path, headers: { host, 'x-forwarded-proto': 'https', 'accept-language': 'ja' } }, (res) => {
    let body = ''
    res.setEncoding('utf8').on('data', (c) => { body += c }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
  }).on('error', reject)
})

async function check(origin) {
  const { host } = new URL(origin)
  const port = await freePort()
  const env = { ...process.env, APP_ORIGIN: origin, APP_ENV: 'production', NODE_ENV: 'production' }
  for (const name of ['DEV_PASSWORD', 'MAINTENANCE_MODE', 'RECRUITMENTS_OPEN']) delete env[name]
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  try {
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 120) throw new Error('アプリが起動しません')
      if (await request(port, host, '/api/health').then(() => true, () => false)) break
      await new Promise((r) => setTimeout(r, 250))
    }
    for (const path of PAGES) {
      const { status, headers, body } = await request(port, host, path)
      expect(status === 200, `${origin}${path}: ${status}`)
      expect(!`${JSON.stringify(headers)}${body}`.includes('localhost'), `${origin}${path}: localhost が出ている`)
      for (const name of ['og:image', 'twitter:image']) {
        const urls = [...body.matchAll(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`, 'g'))].map((m) => m[1])
        expect(urls.length > 0 && urls.every((u) => u.startsWith(`${origin}/`)), `${origin}${path}: ${name} が ${urls.join(' ') || '無い'}`)
      }
    }
    for (const [path, locale] of [['/nope', 'ja'], ['/en/nope/deep', 'en'], ['/es/nope', 'es'], ['/dev-login', 'ja'], ['/en/dev-login', 'en']]) {
      const { status, body } = await request(port, host, path)
      expect(status === 404 && body.includes(notFoundTitle(locale)) && !body.includes('localhost'), `${origin}${path}: 404 の画面でない (${status})`)
    }
    for (const [path, to] of [['/login?reason=suspended', '/'], ['/en/sos/dashboard', '/en/home'], ['/es/profile', '/es/me']]) {
      const { status, headers } = await request(port, host, path)
      const location = headers.location ? new URL(headers.location, origin).href : null
      expect(status === 307 && location === `${origin}${to}`, `${origin}${path}: ${status} ${headers.location}`)
    }
  } finally {
    server.kill()
  }
}

// 作り置きのページ
for (const f of readdirSync('.next/server', { recursive: true }).filter((x) => /\.(html|rsc|meta)$/.test(x))) {
  expect(!readFileSync(join('.next/server', f), 'utf8').includes('localhost'), `.next/server/${f}: localhost が出ている`)
}
for (const origin of ORIGINS) await check(origin)
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`ビルドした画面: ${ORIGINS.length} つの住所 × ${PAGES.length} 画面、404、v1 の URL とも正しい`)
