// 404・エラー・準備中の画面。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTranslator } from 'use-intl/core'
import { locales } from '../../src/i18n/routing'

const messages = (locale: string, file: string) => JSON.parse(readFileSync(join('messages', locale, file), 'utf8'))

test('いちばん外のエラーの画面が持つ文は、messages と同じ', () => {
  const source = readFileSync('src/app/global-error.tsx', 'utf8')
  for (const locale of locales) {
    const { error, toTop } = messages(locale, 'common.json').trouble
    const line = source.split('\n').find((l) => l.startsWith(`  ${locale}: {`)) ?? ''
    for (const text of [error.title, error.lead, error.retry, toTop]) assert.ok(line.includes(`'${text}'`) || line.includes(JSON.stringify(text)), `${locale}: ${text}`)
  }
})

test('エラーの画面は、誤りの中身を読まない', () => {
  for (const file of ['src/app/global-error.tsx', 'src/app/[locale]/error.tsx', 'src/components/app/ErrorScreen.tsx']) assert.doesNotMatch(readFileSync(file, 'utf8'), /\berror\.(message|digest|stack)|\(\{[^}]*\berror\b[^}]*\}:/, file)
})

test('手伝いの募集の画面はどれも、入口が閉じていれば「準備中」を出す(自分の応募だけは、閉じていても開ける)', () => {
  const root = 'src/app/[locale]'
  const pages = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /recruitments\/.*page\.tsx$|recruitments\/page\.tsx$/.test(f))
  assert.equal(pages.length, 7)
  for (const f of pages) assert.match(readFileSync(join(root, f), 'utf8'), f.startsWith('admin/') ? /recruitmentsOpen\) return <List \/>/ : /<(TeamPage|RecruitmentGate)[ >]/, f)
  assert.match(readFileSync('src/components/support/recruitTeam.tsx', 'utf8'), /me\.recruitmentsOpen \? children :/)
})

test('連絡先のメールの説明は、コーディネーターを募っているあいだだけ、声かけと契約に触れる', () => {
  for (const [locale, word] of [['ja', /コーディネーター/], ['en', /coordinator/], ['es', /coordina/]] as const) {
    const t = createTranslator({ locale, messages: messages(locale, 'support.json'), namespace: 'org' }) as unknown as (key: string, values: object) => string
    assert.match(t('contactEmailTip', { coordinator: 'yes' }), word)
    const closed = t('contactEmailTip', { coordinator: 'no' })
    assert.doesNotMatch(closed, word)
    assert.doesNotMatch(closed, / {2}|。。|\.\.|[{}]/)
    console.log(closed)
  }
})
