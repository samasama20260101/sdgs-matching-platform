// ボットよけ(Cloudflare Turnstile、#225)の判定。実行: npm run test:units
// Cloudflare には聞かない(答えは、公式の文書にある形をここで作って渡す)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { contactDecision, isCaptchaError, isRetryableWidgetError, judgeSiteverify, otherLoginMethods, readTurnstileToken, trialMayUseAi } from '../../src/lib/domain/turnstile'
import { verifyTurnstile } from '../../src/lib/server/turnstile'

const expected = { action: 'contact' as const, hostnames: ['app.samasama.site'], tokenGiven: true }
const ok = { success: true, 'error-codes': [], action: 'contact', hostname: 'app.samasama.site' }
const failed = (...codes: string[]) => ({ status: 200, body: { success: false, 'error-codes': codes } })

// --- 確かめの答えの読み方
assert.equal(judgeSiteverify({ status: 200, body: ok }, expected), 'passed')
// 別の場所・別のサイトで取った印、action のない印は断る
assert.equal(judgeSiteverify({ status: 200, body: { ...ok, action: 'trial' } }, expected), 'rejected')
assert.equal(judgeSiteverify({ status: 200, body: { ...ok, action: undefined } }, expected), 'rejected')
assert.equal(judgeSiteverify({ status: 200, body: { ...ok, hostname: 'example.com' } }, expected), 'rejected')
assert.equal(judgeSiteverify({ status: 200, body: { ...ok, success: 'true' } }, expected), 'rejected')
// 印がない人(部品が動かない端末)は、偽物と分ける。何か送ってきたのに確かめられない値だったときは、印がないとは扱わない
assert.equal(judgeSiteverify(failed('missing-input-response'), { ...expected, tokenGiven: false }), 'missing')
// 偽物・使用済み・形の壊れた送信は断る
for (const code of ['missing-input-response', 'invalid-input-response', 'timeout-or-duplicate', 'bad-request']) {
  assert.equal(judgeSiteverify(failed(code), expected), 'rejected', code)
}
assert.equal(judgeSiteverify({ status: 200, body: { success: false } }, expected), 'rejected')
assert.equal(judgeSiteverify({ status: 400, body: { success: false, 'error-codes': ['invalid-input-response'] } }, expected), 'rejected')
// Cloudflare に聞けない・こちらの鍵の誤りは、送った人のせいにしない
for (const code of ['internal-error', 'missing-input-secret', 'invalid-input-secret']) {
  assert.equal(judgeSiteverify(failed(code), expected), 'unavailable', code)
}
assert.equal(judgeSiteverify({ status: 503, body: null }, expected), 'unavailable')
assert.equal(judgeSiteverify({ status: 429, body: {} }, expected), 'unavailable')
assert.equal(judgeSiteverify({ status: 200, body: null }, expected), 'unavailable')

// --- 場所ごとの扱い: 聞けないとき、お問い合わせは通し、体験は AI を使わない。印がないとき、お問い合わせは別枠で受ける
const outcomes = ['passed', 'missing', 'rejected', 'unavailable', 'disabled'] as const
assert.deepEqual(outcomes.map(contactDecision), ['accept', 'acceptUnchecked', 'refuse', 'accept', 'accept'])
assert.deepEqual(outcomes.map(trialMayUseAi), [true, false, false, false, true])

// --- 印の形
assert.equal(readTurnstileToken(' abc '), 'abc')
assert.equal(readTurnstileToken('x'.repeat(2048))?.length, 2048)
for (const v of ['', '  ', 'x'.repeat(2049), null, undefined, 1, {}, ['a']]) assert.equal(readTurnstileToken(v), null)

// --- 部品のエラー: 設定と端末の時計の誤りは、待たずに知らせる
for (const code of ['300010', '600010', '200500', '110600', '110620', 300030]) assert.equal(isRetryableWidgetError(code), true, String(code))
for (const code of ['110100', '110110', '110200', '200100', '400020', '400021', '400070']) assert.equal(isRetryableWidgetError(code), false, code)

// --- Supabase Auth がボットよけの理由で断ったか
assert.equal(isCaptchaError({ code: 'captcha_failed', message: 'captcha protection: request disallowed (no captcha_token found)' }), true)
assert.equal(isCaptchaError({ code: 'unexpected_failure', message: 'captcha verification process failed' }), true)
assert.equal(isCaptchaError({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' }), false)
assert.equal(isCaptchaError({}), false)
assert.equal(isCaptchaError(null), false)

// --- 勧めるログインの方法は、画面に出ているものだけ。3 言語とも、出していない方法の名前が混ざらない
assert.equal(otherLoginMethods({ google: true, line: true }), 'both')
assert.equal(otherLoginMethods({ google: true, line: false }), 'google')
assert.equal(otherLoginMethods({ google: false, line: true }), 'line')
assert.equal(otherLoginMethods({ google: false, line: false }), 'none')
for (const locale of ['ja', 'en', 'es']) {
  const { turnstile } = JSON.parse(readFileSync(`messages/${locale}/app.json`, 'utf8')) as { turnstile: Record<string, string> }
  for (const key of ['loginFailed', 'contactFailed']) {
    const branch = (name: string) => turnstile[key].match(new RegExp(`\\b${name} \\{([^{}]*)\\}`))?.[1] ?? assert.fail(`${locale} ${key} ${name}`)
    assert.match(branch('both'), /Google/)
    assert.match(branch('both'), /LINE/)
    assert.doesNotMatch(branch('google'), /LINE/)
    assert.doesNotMatch(branch('line'), /Google/)
    assert.doesNotMatch(branch('other'), /Google|LINE/)
    assert.doesNotMatch(turnstile[key].split('{methods')[0], /Google|LINE/)
  }
}

// --- サーバーの確かめ(Cloudflare の代わりに、決めた答えを返す)
type Sent = { url: string; body: Record<string, unknown> }
function fake(answer: () => Response | Promise<Response>) {
  const sent: Sent[] = []
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return answer()
  }) as typeof fetch
  return { sent, fetcher }
}
const headers = new Headers({ host: 'staging.example.dev:443', 'cf-connecting-ip': '203.0.113.5' })
const passing = (over: object = {}) => Response.json({ ...ok, hostname: 'staging.example.dev', ...over })

async function main() {
  // 失敗の記録(console)は、この試験では出さない
  console.warn = () => undefined
  console.error = () => undefined
  delete process.env.APP_ORIGIN

  // 秘密の鍵がなければ、聞かずに通す(印がなくても)
  for (const secret of [undefined, '', '  ']) {
    if (secret === undefined) delete process.env.TURNSTILE_SECRET_KEY
    else process.env.TURNSTILE_SECRET_KEY = secret
    const { sent, fetcher } = fake(() => passing())
    const outcome = await verifyTurnstile({ token: null, action: 'contact', headers }, fetcher)
    assert.equal(outcome, 'disabled')
    assert.equal(sent.length, 0)
    assert.equal(contactDecision(outcome) === 'accept' && trialMayUseAi(outcome), true)
  }

  process.env.TURNSTILE_SECRET_KEY = 'test-secret'
  const run = (token: unknown, answer: () => Response | Promise<Response>) => verifyTurnstile({ token, action: 'contact', headers }, fake(answer).fetcher)

  // 秘密の鍵・印・接続元を送る。ホスト名はいま開いているアドレス(ポートは見ない)と、その環境のアプリのアドレス
  const { sent, fetcher } = fake(() => passing())
  assert.equal(await verifyTurnstile({ token: 'tok', action: 'contact', headers }, fetcher), 'passed')
  assert.deepEqual(sent, [{ url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify', body: { secret: 'test-secret', response: 'tok', remoteip: '203.0.113.5' } }])
  assert.equal(await run('tok', () => passing({ hostname: 'app.samasama.site' })), 'passed')
  assert.equal(await run('tok', () => passing({ hostname: 'evil.example' })), 'rejected')

  // 印がないとき: Cloudflare が動いていれば missing、Cloudflare ごと止まっているときは「聞けない」にする(画面でも印を取れないため)
  const noToken = () => Response.json({ success: false, 'error-codes': ['missing-input-response'] })
  for (const none of [undefined, null, '', '  ']) assert.equal(await run(none, noToken), 'missing')
  // 長すぎる値・文字でない値は確かめに出さないが、印がない人の別枠にも入れない
  for (const bad of ['x'.repeat(2049), 1, {}]) assert.equal(await run(bad, noToken), 'rejected')
  assert.equal(await run(undefined, () => new Response('', { status: 503 })), 'unavailable')
  // 時間切れ・つながらない・JSON でない
  assert.equal(await run('tok', () => Promise.reject(new DOMException('timeout', 'TimeoutError'))), 'unavailable')
  assert.equal(await run('tok', () => new Response('<html>')), 'unavailable')

  console.log('turnstile: ok')
}

main().catch((e) => { process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`); process.exit(1) })
