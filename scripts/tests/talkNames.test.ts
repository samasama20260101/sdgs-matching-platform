// やりとりの一覧の、最後の文の書き手の出し方。「あなた」は書いた本人にだけ出し、相談する側の一覧に団体の中の人の名前を渡さない。
// 本物の lastMessagesFor と TalkRow を、DB だけ偽物にして通す。実行: npm run test:units
import { mount } from './clickable'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ReactNode } from 'react'
import { stubModules } from './apiOnPostgres'

type Row = Record<string, unknown>
let messages: Row[] = []
// 書いた人を引き直す問い合わせ。eq と in だけを使う
const query = () => {
  let rows = messages
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q },
    in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return q },
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return q
}
stubModules({
  'server-only': {},
  // DB の関数は、書いた人の id を返さない(migrations/v2_08)
  '@/lib/supabase/server': { supabaseAdmin: { rpc: async () => ({ data: messages.map(({ sender_user_id: _, message_type: __, ...m }) => m), error: null }), from: query } },
  'next-intl': { useTranslations: () => (key: string) => `[${key}]`, useLocale: () => 'ja' },
  '@/i18n/navigation': { Link: ({ children }: { children: ReactNode }) => createElement('a', null, children) },
})

const write = (sender: string, role: 'SUPPORTER' | 'CONSULTEE', person: string | null, organization: string | null = null) => {
  messages = [{ case_id: 'c1', content: 'こんにちは', created_at: '2026-12-30T01:02:03.123456+00:00', message_type: 'USER', sender_user_id: sender, sender_role_snapshot: role, sender_display_name_snapshot: person, sender_organization_name_snapshot: organization }]
}
async function row(userId: string, side: 'SUPPORTER' | 'CONSULTEE') {
  const { lastMessagesFor } = await import('../../src/lib/server/lastMessages')
  const { TalkRow } = await import('../../src/components/thread/TalkRow')
  const last = (await lastMessagesFor(['c1'], { userId, side })).get('c1')!
  const m = mount(createElement(TalkRow, { href: '/', title: '題', last, viewer: side }))
  const line = m.all((h) => h.tag === 'span' && h.children.length === 1 && String(h.children[0]).endsWith(': こんにちは'))[0]
  return { who: String(line.children[0]).replace(': こんにちは', ''), yourTurn: m.text().includes('[yourTurn]'), sent: JSON.stringify(last) }
}

test('支える側: 同じ団体のほかの人と、一緒に支援する別の団体の人の文は、やりとりの画面と同じ名前で出す', async () => {
  write('me', 'SUPPORTER', '花子', '見本の団体')
  assert.equal((await row('me', 'SUPPORTER')).who, '[you]')
  const other = await row('colleague', 'SUPPORTER')
  assert.deepEqual([other.who, other.yourTurn], ['見本の団体 花子', false])
  write('gone', 'SUPPORTER', null, '見本の団体')
  assert.equal((await row('me', 'SUPPORTER')).who, '見本の団体 [formerUser]')
  write('solo', 'SUPPORTER', '見本 太郎')
  assert.equal((await row('me', 'SUPPORTER')).who, '見本 太郎')
  write('asker', 'CONSULTEE', 'すず')
  const reply = await row('me', 'SUPPORTER')
  assert.deepEqual([reply.who, reply.yourTurn], ['すず', true])
})

test('相談する側: 同じ会社のほかの人の文は「あなた」にしない。支援団体の中の人の名前は、一覧に渡さない', async () => {
  write('me', 'CONSULTEE', '見本の会社')
  assert.equal((await row('me', 'CONSULTEE')).who, '[you]')
  assert.equal((await row('colleague', 'CONSULTEE')).who, '見本の会社')
  write('staff', 'SUPPORTER', '花子', '見本の団体')
  const got = await row('me', 'CONSULTEE')
  assert.deepEqual([got.who, got.yourTurn, got.sent.includes('花子')], ['見本の団体', true, false])
  // 書いたメンバーが退会しても、団体の名前のまま。個人の支え手なら「退会した人」
  write('gone', 'SUPPORTER', null, '見本の団体')
  assert.equal((await row('me', 'CONSULTEE')).who, '見本の団体')
  write('gone', 'SUPPORTER', null)
  assert.equal((await row('me', 'CONSULTEE')).who, '[formerUser]')
})
