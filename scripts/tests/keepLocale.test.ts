// 言語を切り替えたあとの「戻る」で、前の画面だけ元の言語に戻らないこと。実行: npm run test:units
import { stubModules } from './apiOnPostgres'
import assert from 'node:assert/strict'

stubModules({ '@/i18n/navigation': { usePathname: () => '/', useRouter: () => ({}) } })

void (async () => {
  const { createLocaleKeeper, localeOfUrl } = await import('../../src/lib/client/keepLocale')

  assert.equal(localeOfUrl('/start'), 'ja')
  assert.equal(localeOfUrl('/en'), 'en')
  assert.equal(localeOfUrl('/es/cases/1'), 'es')

  // 日本語で 2 画面 → 英語に切り替え → 「戻る」: 日本語の画面に着くので、英語に戻す
  const keeper = createLocaleKeeper()
  assert.equal(keeper.arrived('ja'), null)
  assert.equal(keeper.arrived('en'), null)
  keeper.moved('/contact')
  assert.equal(keeper.arrived('ja'), 'en')
  assert.equal(keeper.arrived('en'), null)
  // 続けて戻っても同じ。進んだときも同じ
  keeper.moved('/')
  assert.equal(keeper.arrived('ja'), 'en')
  assert.equal(keeper.arrived('en'), null)
  // 同じ言語の画面に戻ったあとで自分で切り替えたら、選んだ言語のまま
  keeper.moved('/en/start')
  assert.equal(keeper.arrived('en'), null)
  assert.equal(keeper.arrived('ja'), null)
  // 英語から日本語に替えたときの「戻る」も、日本語のまま
  keeper.moved('/en/contact')
  assert.equal(keeper.arrived('en'), 'ja')
  assert.equal(keeper.arrived('ja'), null)
  // クエリだけが違う項目に戻った(画面の言語が替わらない)すぐあとに切り替えても、元に戻さない
  keeper.moved('/support/find')
  assert.equal(keeper.arrived('es'), null)

  console.log('keepLocale: ok')
})()
