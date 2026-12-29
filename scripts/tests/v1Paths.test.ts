// v1 の URL を v2 の画面へ送る表(src/lib/domain/v1Paths.ts)。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { MOVED_PAGES, v1Destination } from '../../src/lib/domain/v1Paths'

// v1 の画面のすべて(2026-12-29 の main の src/app/[locale] の page.tsx)
const V1 = [
  '/', '/dev-login', '/forgot-password', '/login', '/reset-password', '/signup', '/verify-email', '/admin/dashboard', '/admin/login', '/admin/mask-lab', '/admin/news', '/admin/regions',
  '/change-email', '/change-password', '/contact', '/maintenance', '/news', '/news/[id]', '/privacy', '/profile', '/sos/cases', '/sos/dashboard', '/sos/disaster', '/sos/hearing', '/sos/result/[id]',
  '/story', '/supporter/case/[id]', '/supporter/dashboard', '/supporter/members', '/supporter/no-organization', '/supporters', '/supporters/[id]', '/terms', '/trial',
]
const ID = '3f0c1a52-7d7e-4c55-9a51-0f2b6f6f9a10'
const hasPage = (path: string) => ['', '(auth)/'].some((group) => existsSync(`src/app/[locale]/${group}${path.replace(ID, '[id]').slice(1)}/page.tsx`))

test('v1 の画面はどれも、v2 にもあるか、v2 にある画面へ送る。v2 にもある画面は送らない', () => {
  for (const page of V1) {
    const to = v1Destination(page.replace('[id]', ID))
    if (hasPage(page)) assert.equal(to, null, page)
    else assert.ok(to && hasPage(to), `${page} → ${to}`)
  }
  assert.deepEqual(Object.keys(MOVED_PAGES).filter((p) => !V1.includes(p)), [])
})

test('言語の接頭辞を保つ', () => {
  assert.equal(v1Destination('/login'), '/')
  assert.equal(v1Destination('/en/login'), '/en')
  assert.equal(v1Destination('/ja/login'), '/')
  assert.equal(v1Destination('/es/profile'), '/es/me')
  assert.equal(v1Destination('/en/sos/hearing/'), '/en/consult/new')
})

test('相談 1 件は、同じ id の画面へ。id の形でなければ送らない', () => {
  assert.equal(v1Destination(`/sos/result/${ID}`), `/cases/${ID}`)
  assert.equal(v1Destination(`/en/supporter/case/${ID}`), `/en/support/cases/${ID}`)
  for (const path of ['/sos/result/1', '/sos/result//evil.example', `/sos/result/${ID}/x`, '/supporter/case/..%2F', '/constructor', '/toString', '/fr/login', '/loginx']) assert.equal(v1Destination(path), null, path)
})
