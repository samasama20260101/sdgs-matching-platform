// 文字の大きさの設定(引き続き考えることの 19)。実行: npm run test:units
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseTextSize, textSizeAttr, textSizeBootScript, TEXT_SIZE_KEY } from '../../src/lib/domain/textSize'

// 覚えた値の読み方: 知らない値や読めないときは「ふつう」
assert.equal(parseTextSize('large'), 'large')
assert.equal(parseTextSize('normal'), 'normal')
assert.equal(parseTextSize(null), 'normal')
assert.equal(parseTextSize(undefined), 'normal')
assert.equal(parseTextSize('LARGE'), 'normal')

// 「ふつう」は属性を付けない
assert.equal(textSizeAttr('normal'), null)
assert.equal(textSizeAttr('large'), 'large')

// 最初の描画の前のスクリプト: 覚えた値が large のときだけ属性を付ける。localStorage が使えなくても落ちない
function run(stored: string | null, throws = false) {
  const attrs: Record<string, string> = {}
  const localStorage = { getItem: (k: string) => { if (throws) throw new Error('blocked'); return k === TEXT_SIZE_KEY ? stored : null } }
  const document = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v } } }
  new Function('localStorage', 'document', textSizeBootScript())(localStorage, document)
  return attrs
}
assert.deepEqual(run('large'), { 'data-text-size': 'large' })
assert.deepEqual(run('normal'), {})
assert.deepEqual(run(null), {})
assert.deepEqual(run('large', true), {})

console.log('textSize: ok')

// 画面の文字の大きさは text-t13 のような名前で書く。text-[13px] と書くと「わたし」の文字の大きさが効かない
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : path.endsWith('.tsx') ? [path] : []
  })
}
const offenders = walk(join(process.cwd(), 'src')).filter((f) => /text-\[\d+(\.\d+)?px\]/.test(readFileSync(f, 'utf8')))
assert.deepEqual(offenders, [], `text-[Npx] を使っている: ${offenders.join(', ')}`)
console.log('textSize (px の文字の大きさなし): ok')

// 相談する側と支える側の画面は、文字の大きさを役割の名前 6 つで書く(docs/ui_rules.md、#219)。数字の名前(text-t13)は運営の画面だけに残す
const extra = walk(join(process.cwd(), 'src'))
  .filter((f) => !/[\\/](admin|api)[\\/]/.test(f))
  .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\btext-t\d+(?:_\d+)?\b/g)].map((m) => `${f}: ${m[0]}`))
assert.deepEqual(extra, [], `役割の名前でない文字の大きさ: ${extra.join(', ')}`)
console.log('textSize (役割の名前だけ): ok')

// 相談する側と公開の画面は 16px を下回らず、差は入口の題を除いて 1.25 倍まで(2026-12-23 代表)
const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
const root = /:root \{([^}]*--size-note[^}]*)\}/.exec(css)?.[1] ?? ''
const size = (name: string) => Number(new RegExp(`--size-${name}: (\\d+)px`).exec(root)?.[1])
const reading = ['note', 'body', 'lead', 'head', 'title'].map(size)
assert.ok(reading.every((n) => n >= 16), `16px より小さい: ${reading.join(', ')}`)
assert.ok(Math.max(...reading) / Math.min(...reading) <= 1.25, `大きさの差が大きい: ${reading.join(', ')}`)
console.log('textSize (相談する側の大きさ): ok')
