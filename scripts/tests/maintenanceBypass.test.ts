// メンテナンスの通り抜けの行き先。同じサイトの中だけに送る。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { GET } from '../../src/app/api/maintenance-bypass/route'

const APP = 'https://app.samasama.site'
const open = async (redirect: string | null, token = 'secret') => {
  const url = new URL('/api/maintenance-bypass', APP)
  url.searchParams.set('token', token)
  if (redirect !== null) url.searchParams.set('redirect', redirect)
  return GET(new NextRequest(url))
}
process.env.MAINTENANCE_BYPASS_TOKEN = 'secret'

test('同じサイトのパスへは、そのまま送る', async () => {
  for (const [value, to] of [[null, '/'], ['/', '/'], ['/en/support?tab=a#b', '/en/support?tab=a#b']] as const) {
    const res = await open(value)
    assert.deepEqual([res.status, res.headers.get('location')], [307, APP + to])
    assert.match(res.headers.get('set-cookie') ?? '', /^maintenance-bypass=/)
  }
})

test('ほかのサイトになりうる行き先は「/」へ送る', async () => {
  for (const value of ['//evil.example/x', '///evil.example', '/\\evil.example', '\\\\evil.example', 'https:evil.example', 'https://evil.example', 'http:evil.example', '/\n/evil.example', '/\t/evil.example', '\r\n//evil.example', ' //evil.example', '\u0001//evil.example', '/.//evil.example', '/x/..//evil.example', 'javascript:alert(1)', 'evil.example', `${APP}@evil.example`]) {
    assert.equal((await open(value)).headers.get('location'), `${APP}/`, JSON.stringify(value))
  }
})

test('トークンが違えば 404 で、Cookie を渡さない', async () => {
  const res = await open('/', 'wrong')
  assert.deepEqual([res.status, res.headers.get('set-cookie')], [404, null])
})
