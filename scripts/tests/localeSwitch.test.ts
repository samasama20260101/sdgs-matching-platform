// 言語だけを替えて同じ画面に移るときの行き先。実行: npm run test:units
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canRestoreLocale, samePagePath } from '../../src/lib/client/locale'

const at = (search: string) => Object.assign(globalThis, { window: { location: { search } } })

// ログインのあとの戻り先・会社か地域か・相談所のコードを落とさない
at('?next=%2Fconsult%2Fnew')
assert.equal(samePagePath('/start'), '/start?next=%2Fconsult%2Fnew')
at('?subject=COMMUNITY&shop=abc')
assert.equal(samePagePath('/consult/org'), '/consult/org?subject=COMMUNITY&shop=abc')
at('')
assert.equal(samePagePath('/consult/new'), '/consult/new')

// ログインの往復の途中では作り直さない
assert.equal(canRestoreLocale('/auth/callback'), false)
assert.equal(canRestoreLocale('/auth/line'), false)
for (const path of ['/start', '/home', '/consult/new', '/']) assert.equal(canRestoreLocale(path), true)

// 言語を替える移動で、usePathname の値(クエリなし)をそのまま渡さない
const src = join(__dirname, '../../src')
for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))) {
  assert.doesNotMatch(readFileSync(join(src, file), 'utf8'), /router\.(?:replace|push)\(pathname, \{ locale/, file)
}

console.log('localeSwitch: ok')
