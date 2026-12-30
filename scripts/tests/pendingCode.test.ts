// メールのコード待ちを、読み直しのあとに続ける決まり。実行: npm run test:units
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EMAIL_CODE_TTL_MS, parsePendingCode, PENDING_CODE_KEY, resendWait } from '../../src/lib/domain/pendingCode'
import { clearPendingCode, readPendingCode, savePendingCode } from '../../src/lib/client/pendingCode'

const device = new Map<string, string>()
const localStorage = {
  getItem: (k: string) => device.get(k) ?? null,
  setItem: (k: string, v: string) => void device.set(k, v),
  removeItem: (k: string) => void device.delete(k),
}
const NOW = 1_800_000_000_000
const pending = { email: 'a@example.com', sentAt: NOW }
// window に localStorage だけを置く(sessionStorage に戻すと、読めずに落ちる。iPhone のホーム画面のアプリが終了されると、そちらは消える)
beforeEach(() => { device.clear(); Object.assign(globalThis, { window: { localStorage } }) })

test('期限は、Auth のコードの有効期限と同じ', () => {
  for (const env of ['staging', 'production']) {
    const seconds = Number(readFileSync(`ops/supabase-auth/${env}/supabase/config.toml`, 'utf8').match(/^otp_expiry = (\d+)$/m)?.[1])
    assert.equal(seconds * 1000, EMAIL_CODE_TTL_MS, env)
  }
})

test('期限の中だけ続けられる。過ぎたもの・未来のもの・壊れたものは使わない', () => {
  const raw = JSON.stringify(pending)
  assert.deepEqual([0, 1, EMAIL_CODE_TTL_MS - 1].map((ms) => parsePendingCode(raw, NOW + ms)), [pending, pending, pending])
  for (const now of [NOW + EMAIL_CODE_TTL_MS, NOW - 1]) assert.equal(parsePendingCode(raw, now), null)
  for (const bad of [null, '', 'x', 'null', '1', '{}', '{"email":"","sentAt":1}', '{"email":"a@example.com"}', '{"email":1,"sentAt":1}']) assert.equal(parsePendingCode(bad, NOW), null, String(bad))
})

test('もう一度送れるまでの残りは、送ったときから数える', () => {
  assert.deepEqual([0, 15_500, 60_000, 300_000].map((ms) => resendWait(pending, NOW + ms, 60)), [60, 45, 0, 0])
})

test('置くのはアドレスと時刻だけ。期限が過ぎたら、読んだときに消す', () => {
  const fresh = { email: 'a@example.com', sentAt: Date.now() }
  savePendingCode(fresh)
  assert.deepEqual([JSON.parse(device.get(PENDING_CODE_KEY)!), readPendingCode()], [fresh, fresh])
  clearPendingCode()
  assert.equal(readPendingCode(), null)
  savePendingCode({ ...fresh, sentAt: Date.now() - EMAIL_CODE_TTL_MS })
  assert.deepEqual([readPendingCode(), device.size], [null, 0])
})

test('保存を使えない端末でも止まらない', () => {
  Object.assign(globalThis, { window: { get localStorage() { throw new Error('denied') } } })
  savePendingCode(pending)
  clearPendingCode()
  assert.equal(readPendingCode(), null)
})
