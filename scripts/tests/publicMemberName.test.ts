// 支援団体の公開ページに載せるメンバーの名前の決まり。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePublicMemberName, sameAsNickname } from '../../src/lib/domain/publicMemberName'

const parse = (raw: string) => {
  const r = parsePublicMemberName(raw)
  return r.ok ? r.name : r.reason
}

test('名前を整えて通す', () => {
  for (const [raw, name] of [['  山田　花子 ', '山田 花子'], ['J.Smith', 'J.Smith'], ['Dr. María José O’Neil', 'Dr. María José O’Neil'], ['山田(相談員)', '山田(相談員)'], ['Ｙａｍａｄａ', 'Yamada'], ['Dr.Smith', 'Dr.Smith'], ['St.John', 'St.John'], ['Ana St.John', 'Ana St.John'], ['Dr.St.John', 'Dr.St.John'], ['PROF.TANAKA', 'PROF.TANAKA'], ['Dr.Li', 'Dr.Li'], ['葛󠄀城', '葛󠄀城'], ['あ'.repeat(40), 'あ'.repeat(40)], ['𠮷'.repeat(40), '𠮷'.repeat(40)]]) assert.equal(parse(raw), name)
})

test('空・長すぎる・見えない文字・URL は断る', () => {
  assert.equal(parse(' 　 '), 'EMPTY')
  assert.equal(parse('あ'.repeat(41)), 'LENGTH')
  // 整えると伸びる文字(1 文字が 4 文字になる)も、整えたあとの長さで見る
  assert.equal(parse('㍿'.repeat(11)), 'LENGTH')
  for (const hidden of ['山田\n花子', '山田\t花子', '山田\u0000', '\u202e山田花子', '山田\u200b花子', '山田\u2028花子', '\u3164']) assert.equal(parse(hidden), 'CHARACTERS', JSON.stringify(hidden))
  for (const url of ['https://example.com', 'HTTP://x', 'www.example', 'example.com', '山田 example.co.jp', 'ｅｘａｍｐｌｅ．ｃｏｍ', 't.me/yamada', 'line.me', 'Example.Com', 'dr.smith', 'St.Com', 'Dr.Example.com', 'x-Dr.Smith', 'Dr.Smith example.com']) assert.equal(parse(url), 'URL', url)
})

test('呼び名と同じかは、空白・全角半角・大文字小文字の違いを除いて見る', () => {
  assert.ok(sameAsNickname('はな こ', 'はなこ'))
  assert.ok(sameAsNickname('ＨＡＮＡ', 'hana'))
  assert.ok(!sameAsNickname('山田花子', 'はなこ'))
  assert.ok(!sameAsNickname('', ''))
})
