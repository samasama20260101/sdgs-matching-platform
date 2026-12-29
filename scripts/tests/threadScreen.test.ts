// やりとりの入力欄が、メッセージに重ならないこと。開いた直後・訳を出したとき・訳の同意を聞いているときのどれでも。
// 重なりは CSS で決まるので、入力欄が画面に張り付かず、最後の文のあとに並ぶことを見る。実行: npm run test:units
import { mount, type Host } from './clickable'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { stubModules } from './apiOnPostgres'

let consent = true
const message = (id: string, o: object = {}) => ({ id, kind: 'USER', content: 'Hello', system: null, mine: false, side: 'SUPPORTER', senderLabel: '見本の団体', senderWithdrawn: false, senderPhotoOfferId: null, originalLanguage: 'en', translation: 'こんにちは', createdAt: '2026-12-01T00:00:00Z', ...o })
const t = (key: string) => `[${key}]`
stubModules({
  'next-intl': { useTranslations: () => t, useLocale: () => 'ja' },
  '@/lib/client/api': { apiFetch: async () => ({ messages: [message('m1')], open: true }), ApiError: class extends Error {} },
  '@/components/app/SessionProvider': { useReadyMe: () => ({ translateConsent: consent }), useSession: () => ({ refresh: async () => undefined }) },
  '@/lib/client/usePrivateImages': { usePrivateImages: () => new Map(), facePhotoPath: () => '' },
})
Object.assign(globalThis, { window: { setInterval: () => 0, clearInterval: () => undefined }, document: { visibilityState: 'visible' } })

const order = (m: ReturnType<typeof mount>) => m.all((h) => h.tag === 'li' || h.tag === 'textarea').map((h) => h.tag)
const classesAround = (m: ReturnType<typeof mount>) => m.all((h) => { const has = (n: Host): boolean => n.children.some((c) => typeof c !== 'string' && (c.tag === 'textarea' || has(c))); return has(h) || h.tag === 'textarea' }).map((h) => String(h.props.className ?? '')).join(' ')

test('入力欄は最後の文のあとに並び、画面に張り付かない', async () => {
  const { Thread } = await import('../../src/components/thread/Thread')
  for (const agreed of [true, false]) {
    consent = agreed
    const m = mount(createElement(Thread, { caseId: 'c1' }))
    await m.settle()
    const check = (when: string) => {
      assert.deepEqual(order(m), ['li', 'textarea'], when)
      assert.doesNotMatch(classesAround(m), /\b(sticky|fixed|absolute)\b/, when)
    }
    check('開いた直後')
    await m.press('[translate]')
    assert.ok(m.text().includes(agreed ? '[translated]' : '[consentTitle]'))
    check(agreed ? '訳を出したとき' : '訳の同意を聞いているとき')
  }
})
