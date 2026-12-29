// 提案の見本(/trial/suggestions)。架空と分かる名前だけを出し、どこにもつながらず、費用の掛かる物を呼ばない。実行: npm run test:units
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const page = read('src/components/consult/SuggestionSample.tsx')
const keys = [...page.matchAll(/\{ key: '(\w+)', kind:/g)].map((m) => m[1])
assert.ok(keys.length >= 3, '見本の相談先が読めていない')

type Item = { name: string; topic: string; reason: string; hours?: string }
for (const [locale, mark] of [['ja', /\(架空\)$/], ['en', /\(fictional\)$/], ['es', /\((ficticia|ficticio)\)$/]] as const) {
  const sample = JSON.parse(read(`messages/${locale}/consult.json`)).trial.suggestions as { items: Record<string, Item> }
  assert.deepEqual(Object.keys(sample.items).sort(), [...keys].sort(), `${locale}: 画面と文言の相談先が合わない`)
  for (const [key, item] of Object.entries(sample.items)) {
    assert.match(item.name, mark, `${locale} ${key}: 名前に架空の印がない`)
    const { hours, ...rest } = item
    assert.match(hours ?? '8:30–17:15', /8:30[–〜]17:15$/, `${locale} ${key}: 受付時間`)
    assert.doesNotMatch(Object.values(rest).join(' '), /\d|https?:|www\./, `${locale} ${key}: 電話番号や URL を書かない`)
  }
}

// 1 件の見た目は本物の提案と同じ部品
const real = read('src/components/consult/Referrals.tsx')
for (const [name, code] of [['見本', page], ['相談の画面', real]] as const) assert.match(code, /<SuggestionItem\b/, `${name}が SuggestionItem を使っていない`)

// 電話・サイトには関数だけを渡し、API・DB・AI を呼ばない
assert.match(page, /call=\{press\}\s+website=\{press\}/)
for (const code of [page, read('src/app/[locale]/trial/suggestions/page.tsx')]) {
  assert.doesNotMatch(code, /apiFetch|fetch\(|useLoad|supabase|tel:|https?:|lib\/(ai|server|client\/api)/)
}
