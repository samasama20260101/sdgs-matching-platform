// スマホへの通知(Web Push)。鍵のない環境では、manifest・画面・API・送信が今までと 1 つも変わらないこと、鍵のある環境での送信・登録・解除。実行: npm run test:units
// 移行をすべて流した DB に、アプリと同じ service_role で、本物の API と送信をつなぐ。通知のサーバーへの通信だけを受け止め、中身は自前の復号で読む
import { test, before, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createHash, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, verify } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { id, P, recruitmentDb } from './recruitmentFixture'
import { isPushEndpoint } from '../../src/lib/domain/pushEndpoint'
import { webPushKeys } from '../../src/lib/webPushKeys'
import type { NoticeKind } from '../../src/lib/server/notifyUser'

// 鍵は、その場で作る
const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
const KEYS = {
  WEB_PUSH_VAPID_PUBLIC_KEY: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]).toString('base64url'),
  WEB_PUSH_VAPID_PRIVATE_KEY: jwk.d!,
  WEB_PUSH_VAPID_SUBJECT: 'https://app.example/contact',
}
const setKeys = (on: boolean) => { for (const [k, v] of Object.entries(KEYS)) { if (on) process.env[k] = v; else delete process.env[k] } }

const db = recruitmentDb('webPush', 55462)
const { skip, ok } = db
const root = supabaseOn({ ...db, args: () => db.args('service_role') })
let read: string[] = []
let me: string = P.花子
let agreed = true
// 主担当を引き継いだ印(DB から取り出したもの)
let handovers: unknown[] = []
let mails: { to: string; subject: string; text: string }[] = []
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { ...root, rpc: (name: string, args: Record<string, unknown>) => (name === 'take_lead_notices' ? Promise.resolve({ data: handovers, error: null }) : root.rpc(name, args)), from: (table: string) => { read.push(table); return root.from(table) }, auth: { admin: { getUserById: async (u: string) => ({ data: { user: { email: `${u}@example.com` } }, error: null }) } } } },
  '@/lib/api/auth': {
    requireAuthUser: async () => ({ authUser: { id: me, email: 'me@example.com', identities: [{ provider: 'email' }] }, aal: 'aal1' }),
    requireActiveAppUser: async (_: Request, o: { allowOutdatedConsent?: boolean } = {}) => (agreed || o.allowOutdatedConsent ? { appUser: { id: me } } : { response: Response.json({ code: 'TERMS_CONSENT_REQUIRED' }, { status: 403 }) }),
  },
  '@/lib/faces': { loadFaces: async () => ({ organizations: [], individual: null }) },
  '@/lib/server/municipalities': { municipalityName: async () => null, regionName: async () => null },
  '@/lib/server/recruitmentNotices': { sendRecruitmentNoticesSoon: async () => undefined },
  '@opennextjs/cloudflare': { getCloudflareContext: async () => ({ env: { EMAIL: { send: async (m: { to: string; subject: string; text: string }) => { mails.push({ to: m.to, subject: m.subject, text: m.text }); return { messageId: '1' } } } } }) },
})

// 通知のサーバーの代わり
type Sent = { url: string; headers: Headers; body: Buffer; redirect: string | undefined }
let sent: Sent[] = []
let answer: (url: string, signal: AbortSignal) => Response | Promise<Response> = () => new Response(null, { status: 201 })
mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
  assert.equal(init.method, 'POST')
  assert.ok(init.signal instanceof AbortSignal)
  sent.push({ url, headers: new Headers(init.headers), body: Buffer.from(init.body as Uint8Array), redirect: init.redirect })
  return answer(url, init.signal)
})
let logs: string[] = []
let warnings: string[] = []
mock.method(console, 'warn', (...a: unknown[]) => { warnings.push(a.map(String).join(' ')) })
mock.method(console, 'error', (...a: unknown[]) => { logs.push(a.map(String).join(' ')) })

before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (!skip) db.people()
  setKeys(true)
  process.env.NOTIFY_FROM_EMAIL = 'no-reply@example.com'
  me = P.花子
  agreed = true
  answer = () => new Response(null, { status: 201 })
  ;[read, mails, sent, logs] = [[], [], [], []]
})

// 端末: ブラウザが作る鍵の組と宛先
function device(n: number, host = 'fcm.googleapis.com') {
  const ecdh = createECDH('prime256v1')
  const p256dh = ecdh.generateKeys('base64url')
  const auth = randomBytes(16)
  return { json: { endpoint: `https://${host}/fcm/send/device-${n}`, p256dh, auth: auth.toString('base64url') }, ecdh, auth }
}
type Device = ReturnType<typeof device>
const register = async (user: string, d: Device) => { me = user; assert.equal((await callApi('me/push', 'POST', { json: d.json })).status, 200) }

// RFC 8291・8188 のとおりに、端末の側で復号する(送る部品とは別に書いたもの)
function decrypt(d: Device, body: Buffer): { title: string; body: string; path: string } {
  const [salt, serverKey] = [body.subarray(0, 16), body.subarray(21, 21 + body[20])]
  const hkdf = (key: Buffer, s: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync('sha256', key, s, info, length))
  const ikm = hkdf(d.ecdh.computeSecret(serverKey), d.auth, Buffer.concat([Buffer.from('WebPush: info\0'), d.ecdh.getPublicKey(), serverKey]), 32)
  const record = body.subarray(21 + body[20])
  const aes = createDecipheriv('aes-128-gcm', hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  aes.setAuthTag(record.subarray(-16))
  const plain = Buffer.concat([aes.update(record.subarray(0, -16)), aes.final()])
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'))
}
const rows = () => ok("SELECT coalesce(string_agg(user_id || ' ' || right(endpoint, 8), ',' ORDER BY endpoint), '') FROM push_subscriptions")
const pushOn = (user: string) => ok(`SELECT coalesce((SELECT push_enabled FROM notification_prefs WHERE user_id = '${user}'), false)`) === 't'
const notify = async () => await import('../../src/lib/server/notifyUser')

// ---- 鍵のない環境(本番の既定)は、今までと 1 つも変わらない ----

test('鍵は、3 つが正しい形でそろったときだけ使う', () => {
  assert.deepEqual(webPushKeys(KEYS), { publicKey: KEYS.WEB_PUSH_VAPID_PUBLIC_KEY, privateKey: KEYS.WEB_PUSH_VAPID_PRIVATE_KEY, subject: KEYS.WEB_PUSH_VAPID_SUBJECT })
  assert.ok(webPushKeys(Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, ` ${v}\n`]))))
  assert.equal(webPushKeys({}), null)
  for (const k of Object.keys(KEYS)) for (const bad of [undefined, '', '  ', 'x', `${KEYS[k as keyof typeof KEYS]} x`]) assert.equal(webPushKeys({ ...KEYS, [k]: bad }), null, `${k}=${bad}`)
  // 組違い(別の鍵の公開鍵)と、曲線の上にない点・0 の秘密鍵。警告は 1 行だけで、値は書かない
  const other = createECDH('prime256v1').generateKeys('base64url')
  const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url')
  for (const bad of [{ WEB_PUSH_VAPID_PUBLIC_KEY: other }, { WEB_PUSH_VAPID_PUBLIC_KEY: offCurve }, { WEB_PUSH_VAPID_PRIVATE_KEY: 'A'.repeat(43) }]) {
    warnings = []
    for (let i = 0; i < 3; i++) assert.equal(webPushKeys({ ...KEYS, ...bad }), null)
    assert.equal(warnings.length, 1)
    for (const value of [...Object.values(KEYS), ...Object.values(bad)]) assert.equal(warnings[0].includes(value), false)
  }
  // 鍵を入れていない環境では、何も書かない
  warnings = []
  webPushKeys({})
  assert.deepEqual(warnings, [])
  // 公開鍵と秘密鍵の取り違え
  assert.equal(webPushKeys({ ...KEYS, WEB_PUSH_VAPID_PUBLIC_KEY: KEYS.WEB_PUSH_VAPID_PRIVATE_KEY, WEB_PUSH_VAPID_PRIVATE_KEY: KEYS.WEB_PUSH_VAPID_PUBLIC_KEY }), null)
})

test('manifest: 鍵がなければ、public/ に置いていたときと 1 バイトも違わない。鍵があれば、変わるのは display・id・start_url だけ', async () => {
  const { GET, dynamic } = await import('../../src/app/site.webmanifest/route')
  setKeys(false)
  const before = GET()
  const text = await before.text()
  // 2026-12-29 までの public/site.webmanifest
  assert.equal(createHash('sha256').update(text).digest('hex'), 'b336fbe054c2a3e2521364046a2eed4855334be6e9d471677b8365321544de88')
  assert.equal(JSON.parse(text).display, 'browser')
  setKeys(true)
  const after = GET()
  assert.deepEqual(JSON.parse(await after.text()), { ...JSON.parse(text), display: 'standalone', id: '/', start_url: '/' })
  for (const r of [before, after]) assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'application/manifest+json', 'public, max-age=0, must-revalidate'])
  // ビルドのときに作り置きしない。public/ に同じ名前のファイルがあると、そちらが配られる
  assert.equal(dynamic, 'force-dynamic')
  assert.equal(existsSync('public/site.webmanifest'), false)
})

test('鍵がなければ、API の返り値は今までと同じで、登録は断る', { skip }, async () => {
  setKeys(false)
  const body = (await callApi('me', 'GET')).body
  assert.deepEqual(Object.keys(body), ['onboarded', 'email', 'person', 'consentsUpToDate', 'supporterConsentUpToDate', 'translateConsent', 'coordinatorApplicationsOpen', 'recruitmentsOpen', 'faces', 'mfa', 'loginMethods'])
  const prefs = { email: false, push: false, match: true }
  assert.deepEqual(await callApi('me/notifications', 'GET'), { status: 200, body: prefs })
  assert.deepEqual(await callApi('me/push', 'GET'), { status: 200, body: { publicKey: null, endpointHashes: [] } })
  const refused = await callApi('me/push', 'POST', { json: device(1).json })
  assert.deepEqual([refused.status, refused.body.code, rows(), pushOn(P.花子)], [403, 'PUSH_UNAVAILABLE', '', false])
  setKeys(true)
  assert.deepEqual((await callApi('me', 'GET')).body, { ...body, webPush: true })
  assert.deepEqual(await callApi('me/notifications', 'GET'), { status: 200, body: prefs })
})

test('鍵がなければ、登録が残っていても、通知のための読み取りも送信もしない。メールは、鍵があるときと同じものが同じ人に届く', { skip }, async () => {
  await register(P.花子, device(1))
  ok(`INSERT INTO notification_prefs (user_id, email_enabled) VALUES ('${P.花子}', true), ('${P.次郎}', true) ON CONFLICT (user_id) DO UPDATE SET email_enabled = true`)
  const { notifyUsers, notifyNudged } = await notify()
  const nudge = { caseId: id(51), displayId: 'CASE-00051', coordinatorName: '見本市役所', organizationId: id(21) }
  const run = async () => {
    ;[mails, sent, read] = [[], [], []]
    const result = [await notifyUsers([P.花子, P.次郎, P.三郎], 'CHOSEN'), await notifyNudged([P.花子], nudge)]
    return { result, mails, sent: sent.length, read: [...new Set(read)].sort() }
  }
  setKeys(false)
  const without = await run()
  assert.deepEqual([without.sent, without.read, without.mails.length], [0, ['notification_prefs', 'users'], 3])
  setKeys(true)
  const withKeys = await run()
  assert.deepEqual([withKeys.sent, withKeys.result, withKeys.mails], [2, without.result, without.mails])
})

test('画面は、/api/me の webPush があるときだけ、行・説明の追加・ログアウトのときの通信を出す', () => {
  const page = readFileSync('src/app/[locale]/me/page.tsx', 'utf8')
  assert.equal(page.split('<PushToggle').length, 2)
  assert.match(page, /\{webPush && <PushToggle /)
  assert.match(page, /\{webPush && <><br \/>\{t\('notificationsTipPush'\)\}<\/>\}/)
  assert.match(page, /webPush=\{me\.webPush === true\}/)
  const session = readFileSync('src/components/app/SessionProvider.tsx', 'utf8')
  assert.match(session, /const pushUserId = state\.status === 'ready' && state\.me\.webPush \? state\.me\.person\.id : null/)
  assert.match(session, /await endPush\(pushUserId !== null\)\n\s+await signOutEverywhere/)
})

// ---- 送り先 ----

test('宛先は、ブラウザの会社の通知のサーバーの、正規の形の https の URL だけ', () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/dXk:APA91bH-x_y', 'https://fcm.googleapis.com/wp/dXk:APA91bH', 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAA_-',
    'https://web.push.apple.com/QGuQyavXutnMH', 'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB%2fx%3d%3d',
  ]) assert.equal(isPushEndpoint(url), true, url)
  for (const url of [
    '', 'x', '/fcm/send/x', 'http://fcm.googleapis.com/x', 'ftp://fcm.googleapis.com/x', 'data:text/plain,x', 'javascript:fcm.googleapis.com',
    // 似た名前
    'https://fcm.googleapis.com.example.com/x', 'https://example.com/fcm.googleapis.com', 'https://evilfcm.googleapis.com/x', 'https://a.fcm.googleapis.com/x', 'https://storage.googleapis.com/x', 'https://googleapis.com/x',
    'https://push.apple.com/x', 'https://evilpush.apple.com/x', 'https://web.push.apple.com.evil.jp/x', 'https://apple.com/x', 'https://push.services.mozilla.com/x', 'https://xpush.services.mozilla.com/x', 'https://notify.windows.com/x', 'https://anotify.windows.com/x',
    // 大文字・末尾の点・ユーザー情報・ポート
    'https://FCM.googleapis.com/x', 'HTTPS://fcm.googleapis.com/x', 'https://fcm.googleapis.com./x', 'https://web.push.apple.com./x', 'https://user@fcm.googleapis.com/x', 'https://user:pass@fcm.googleapis.com/x', 'https://fcm.googleapis.com@example.com/x', 'https://:@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:443/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com:/x',
    // IP・手元
    'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f.1/x', 'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://169.254.169.254/latest', 'https://localhost/x',
    // IDN・全角・見えない文字
    'https://fcm。googleapis。com/x', 'https://ｆcm.googleapis.com/x', 'https://fcm.googleаpis.com/x', 'https://xn--fcm-x.googleapis.com/x', 'https://пример.push.apple.com/x', 'https://fcm.google\u00adapis.com/x', 'https://fcm.googleapis.com\u0000.example.com/x',
    // 読み方のずれ
    'https:\\\\fcm.googleapis.com\\x', 'https:fcm.googleapis.com/x', 'https:///fcm.googleapis.com/x', 'https://example.com\\@fcm.googleapis.com/x', 'https://example.com#@fcm.googleapis.com/x', 'https://example.com?@fcm.googleapis.com/x', ' https://fcm.googleapis.com/x', 'https://fcm.googleapis.com/x\n', 'https://fcm.\tgoogleapis.com/x',
    'https://fcm.googleapis.com/a/../x', 'https://fcm.googleapis.com/x#y', 'https://fcm.googleapis.com', `https://fcm.googleapis.com/${'x'.repeat(2048)}`,
  ]) assert.equal(isPushEndpoint(url), false, url)
})

test('登録は、送り先と鍵の形が正しいものだけ。断ったときは何も残らない', { skip }, async () => {
  const good = device(1).json
  for (const json of [
    null, {}, { ...good, endpoint: 'https://169.254.169.254/latest' }, { ...good, endpoint: 'https://FCM.googleapis.com/x' }, { ...good, endpoint: 1 },
    { ...good, p256dh: good.p256dh.slice(1) }, { ...good, p256dh: `C${good.p256dh.slice(1)}` }, { ...good, auth: `${good.auth}==` }, { ...good, auth: undefined },
  ]) assert.deepEqual([(await callApi('me/push', 'POST', { json })).status, rows()], [400, ''], JSON.stringify(json))
  assert.equal(pushOn(P.花子), false)
})

// ---- 送信 ----

// 種類ごとの、開く画面。種類を足すと型検査がここを止めるので、スマホへの通知に送ってよいかを決めてから足す
const OPENS: Record<NoticeKind, string> = {
  NEW_OFFER: '/home', RESOLVE_REPORTED: '/home', REFERRAL_TOLD: '/home', SUPPORTER_STOPPED: '/home', NEW_MESSAGE: '/talk', CHOSEN: '/support', INVITED: '/support', LEAD: '/support',
  RECRUIT_APPLIED: '/support', RECRUIT_CANCELLED: '/support', RECRUIT_DECIDED: '/support/applications', RECRUIT_MESSAGE: '/support', RECRUIT_SETTLE: '/support',
}

test('どの知らせでも文は同じで、題・名前・番号・種類が分かる言葉がない。違うのは開く先だけ', { skip }, async () => {
  const d = device(1)
  await register(P.花子, d)
  const { notifyUsers, notifyNudged } = await notify()
  const TEXT = { title: '明日もsamasama', body: '新しい通知があります' }
  for (const [kind, path] of Object.entries(OPENS)) {
    sent = []
    await notifyUsers([P.花子], kind as NoticeKind)
    assert.deepEqual(sent.map((s) => decrypt(d, s.body)), [{ ...TEXT, path }], kind)
  }
  sent = []
  await notifyUsers([P.花子], 'RECRUIT_MESSAGE', `/support/applications/${id(1)}`)
  await notifyNudged([P.花子], { caseId: id(51), displayId: 'CASE-00051', coordinatorName: '見本市役所', organizationId: id(21) })
  assert.deepEqual(sent.map((s) => decrypt(d, s.body)), [{ ...TEXT, path: `/support/applications/${id(1)}` }, { ...TEXT, path: `/support/cases/${id(51)}?face=org:${id(21)}` }])
  // 暗号になった中身の長さも同じ(開く先の長さから種類を推し量れない)
  assert.equal(new Set(sent.map((s) => s.body.length)).size, 1)
  // 言語は本人の設定。使わない言語になっていたら日本語
  for (const [locale, body, path] of [['en', 'You have a new notice', '/en/home'], ['es', 'Tienes un aviso nuevo', '/es/home'], ['zh', TEXT.body, '/home']]) {
    ok(`UPDATE users SET locale = '${locale}' WHERE id = '${P.花子}'`)
    sent = []
    await notifyUsers([P.花子], 'NEW_OFFER')
    assert.deepEqual([decrypt(d, sent[0].body).body, decrypt(d, sent[0].body).path], [body, path])
  }
})

test('送り方: 署名は宛先のサーバーあてで、転送は追わず、届いていない通知は 1 つにまとまる', { skip }, async () => {
  await register(P.花子, device(1, 'web.push.apple.com'))
  await (await notify()).notifyUsers([P.花子], 'CHOSEN')
  const [{ headers, redirect, url }] = sent
  assert.deepEqual([url, redirect, headers.get('ttl'), headers.get('topic'), headers.get('content-encoding')], ['https://web.push.apple.com/fcm/send/device-1', 'manual', '86400', 'notice', 'aes128gcm'])
  const [, header, payload, signature, key] = headers.get('authorization')!.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!
  assert.equal(key, KEYS.WEB_PUSH_VAPID_PUBLIC_KEY)
  assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`), { key: createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')))
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
  assert.deepEqual([claims.aud, claims.sub], ['https://web.push.apple.com', KEYS.WEB_PUSH_VAPID_SUBJECT])
  assert.ok(claims.exp - Date.now() / 1000 <= 24 * 60 * 60)
})

test('届くのは、通知をオンにした人の全部の端末だけ。メールがオフでも届き、オフの人・退会した人・利用停止の人には送らない', { skip }, async () => {
  for (const [user, n] of [[P.花子, 1], [P.花子, 2], [P.次郎, 3], [P.三郎, 4], [P.メンバー, 5]] as const) await register(user, device(n))
  ok(`UPDATE notification_prefs SET push_enabled = false WHERE user_id = '${P.次郎}'; UPDATE users SET is_suspended = true WHERE id = '${P.三郎}'`)
  ok(`UPDATE users SET withdrawn_at = now() WHERE id = '${P.メンバー}'`)
  await (await notify()).notifyUsers([P.花子, P.次郎, P.三郎, P.メンバー, P.花子], 'CHOSEN')
  assert.deepEqual([sent.map((s) => s.url.slice(-8)).sort(), mails], [['device-1', 'device-2'], []])
})

test('退会すると宛先の行が消え、退会のあとに届いた登録も残らない', { skip }, async () => {
  await register(P.花子, device(1))
  ok(`SELECT withdraw_person('${P.花子}')`, 'service_role')
  assert.equal(rows(), '')
  await callApi('me/push', 'POST', { json: device(2).json })
  assert.equal(rows(), '')
})

test('404 と 410 の宛先だけを消す。ほかの失敗では残し、送り直さず、ほかの端末とメールは止めない。ログに宛先を書かない', { skip }, async () => {
  const statuses: Record<string, number> = { 'device-1': 404, 'device-2': 410, 'device-3': 403, 'device-4': 429, 'device-5': 500, 'device-6': 302, 'device-8': 201 }
  for (let n = 1; n <= 8; n++) await register(P.花子, device(n))
  ok(`UPDATE notification_prefs SET email_enabled = true WHERE user_id = '${P.花子}'`)
  answer = (url) => { const status = statuses[url.slice(-8)]; if (!status) throw new TypeError(`Failed to fetch ${url}`); return new Response(status === 302 ? null : 'x', { status, headers: status === 302 ? { location: 'https://169.254.169.254/' } : {} }) }
  let failed = 0
  const told = await (await notify()).notifyUsers([P.花子], 'CHOSEN', undefined, () => { failed += 1 })
  assert.deepEqual([sent.length, told, failed], [8, [`${P.花子}@example.com`], 0])
  assert.deepEqual(rows().split(',').map((r) => r.slice(-8)), ['device-3', 'device-4', 'device-5', 'device-6', 'device-7', 'device-8'])
  assert.equal(logs.length, 5)
  assert.doesNotMatch(logs.join('\n'), /device-|https:|fcm\/send/)
})

test('時間切れになった通知のサーバーには、同じ回の残りを送らない。ほかのサーバーには送る', { skip }, async () => {
  for (let n = 1; n <= 7; n++) await register(P.花子, device(n))
  await register(P.次郎, device(8, 'web.push.apple.com'))
  answer = (url) => { if (url.includes('googleapis')) throw new DOMException('x', 'TimeoutError'); return new Response(null, { status: 201 }) }
  await (await notify()).notifyUsers([P.花子, P.次郎], 'CHOSEN')
  const hosts = sent.map((s) => new URL(s.url).hostname)
  assert.deepEqual([hosts.filter((h) => h === 'fcm.googleapis.com').length <= 5, hosts.filter((h) => h === 'web.push.apple.com').length, rows().split(',').length], [true, 1, 8])
})

// 通知のサーバーが返事をしないまま。中断の合図でだけ終わる
const hang = (signal: AbortSignal) => new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))

test('通知のサーバーが返事をしなくても、7 団体の全員に先にメールが届き、待つのは全部で 1 回だけ', { skip }, async () => {
  const orgs = Array.from({ length: 7 }, (_, i) => ({ organization: id(701 + i), user: id(801 + i) }))
  ok(orgs.map((o, i) => `INSERT INTO users (id, auth_user_id, role, display_name, age_years, age_base_date) VALUES ('${o.user}', '${o.user}', 'PERSON', '支え手${i}', 40, '2026-12-01')`).join(';'))
  for (const [i, o] of orgs.entries()) await register(o.user, device(i, i % 2 ? 'fcm.googleapis.com' : 'web.push.apple.com'))
  ok(orgs.map((o) => `UPDATE notification_prefs SET email_enabled = true WHERE user_id = '${o.user}'`).join(';'))
  handovers = orgs.map((o) => ({ supporter_user_id: null, created_by_user_id: o.user, supporter_organization_id: o.organization }))
  const { sendLeadNotices } = await import('../../src/lib/server/leadNotices')
  let mailsAtFirstPush = -1
  answer = (_, signal) => { if (mailsAtFirstPush < 0) mailsAtFirstPush = mails.length; return hang(signal) }
  const started = Date.now()
  assert.equal(await sendLeadNotices(), 7)
  const took = Date.now() - started
  assert.deepEqual([mailsAtFirstPush, mails.length], [7, 7])
  // 1 団体ずつ待つと 35 秒。5 台ずつ並べて送り、時間切れのサーバーの記録は全体で共有する
  assert.ok(took < 8000, `${took} ms`)
  assert.equal(sent.length, 5)
})

test('1 回の送信は、全体で 10 秒まで。過ぎたら残りを送らない', { skip }, async () => {
  for (const [user, from] of [[P.花子, 0], [P.次郎, 10], [P.三郎, 20]] as const) for (let n = from; n < from + 10; n++) await register(user, device(n))
  // 1 台ごとの 5 秒には掛からないが、遅い
  answer = async () => { await new Promise((resolve) => setTimeout(resolve, 4000)); return new Response(null, { status: 201 }) }
  const started = Date.now()
  await (await notify()).notifyUsers([P.花子, P.次郎, P.三郎], 'CHOSEN')
  assert.ok(Date.now() - started < 13_000)
  assert.equal(sent.length, 15)
  assert.deepEqual(logs, ['[webPush] 時間の上限で打ち切った'])
})

test('まとめて送るとき、同じ人に同じ画面を開く通知は 1 回だけ。重ねて呼んでも、いちばん外側で 1 度に送る。途中で失敗しても、頼まれた分は送る', { skip }, async () => {
  const d = device(1)
  await register(P.花子, d)
  const { notifyUsers } = await notify()
  const { pushesLast } = await import('../../src/lib/server/webPush')
  await assert.rejects(pushesLast(async () => {
    await pushesLast(async () => { await notifyUsers([P.花子], 'LEAD'); await notifyUsers([P.花子], 'LEAD') })
    await Promise.all([notifyUsers([P.花子], 'RECRUIT_CANCELLED'), notifyUsers([P.花子], 'NEW_MESSAGE')])
    assert.equal(sent.length, 0)
    throw new Error('x')
  }), /x/)
  assert.deepEqual(sent.map((s) => decrypt(d, s.body).path).sort(), ['/support', '/talk'])
})

test('メールを続けて送る処理は、通知を最後にまとめる', () => {
  for (const [file, wrapped] of [
    ['src/lib/server/leadNotices.ts', 1], ['src/lib/server/recruitmentNotices.ts', 2], ['src/lib/server/contractEnd.ts', 1], ['src/lib/server/organizationContact.ts', 1],
    ['src/lib/server/withdraw.ts', 1], ['src/app/api/admin/orgs/[id]/route.ts', 1], ['src/app/api/admin/coordinators/[id]/route.ts', 1],
  ] as const) assert.equal(readFileSync(file, 'utf8').split('pushesLast(').length - 1, wrapped, file)
})

test('DB に許していない宛先が入っていても、そこへは送らない', { skip }, async () => {
  const { p256dh, auth } = device(1).json
  ok(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ('${P.花子}', 'https://169.254.169.254/latest', '${p256dh}', '${auth}'); INSERT INTO notification_prefs (user_id, push_enabled) VALUES ('${P.花子}', true)`)
  await (await notify()).notifyUsers([P.花子], 'CHOSEN')
  assert.deepEqual(sent, [])
})

// ---- 登録と解除 ----

test('同じ端末をほかの人が使い始めたら、宛先は今の人のものになり、前の人には届かない', { skip }, async () => {
  await register(P.花子, device(1))
  const next = device(1)
  await register(P.次郎, next)
  assert.equal(rows(), `${P.次郎} device-1`)
  await (await notify()).notifyUsers([P.花子], 'CHOSEN')
  assert.equal(sent.length, 0)
  await (await notify()).notifyUsers([P.次郎], 'CHOSEN')
  assert.equal(decrypt(next, sent[0].body).path, '/support')
})

test('1 人 10 台まで。超えたら古い端末から消す', { skip }, async () => {
  for (let n = 10; n <= 19; n++) await register(P.花子, device(n))
  await register(P.花子, device(10)) // 登録し直した端末は新しいほうに数える
  await register(P.花子, device(20))
  assert.deepEqual(rows().split(',').map((r) => r.slice(-2)), ['10', '12', '13', '14', '15', '16', '17', '18', '19', '20'])
})

test('解除できるのは自分の端末だけ。最後の 1 台がなくなるとオフになる。GET は宛先そのものを返さない', { skip }, async () => {
  await register(P.次郎, device(3))
  await register(P.花子, device(1))
  await register(P.花子, device(2))
  const hash = (n: number) => createHash('sha256').update(device(n).json.endpoint).digest('hex')
  const got = await callApi('me/push', 'GET')
  assert.deepEqual([got.body.publicKey, (got.body.endpointHashes as string[]).sort()], [KEYS.WEB_PUSH_VAPID_PUBLIC_KEY, [hash(1), hash(2)].sort()])
  const remove = async (json: unknown) => (await callApi('me/push', 'DELETE', { json })).status
  assert.equal(await remove({ endpoint: device(3).json.endpoint }), 200)
  assert.deepEqual([rows().split(',').length, pushOn(P.次郎), pushOn(P.花子)], [3, true, true])
  assert.equal(await remove({ endpoint: device(1).json.endpoint }), 200)
  assert.deepEqual([rows(), pushOn(P.花子)], [`${P.花子} device-2,${P.次郎} device-3`, true])
  assert.equal(await remove({ endpoint: device(2).json.endpoint }), 200)
  assert.deepEqual([rows(), pushOn(P.花子)], [`${P.次郎} device-3`, false])
  for (const bad of [null, {}, { all: false }, { endpoint: '' }, { all: true, endpoint: 'x' }]) assert.equal(await remove(bad), 400)
})

test('ログアウト({ all: true })は自分の端末を全部消す。鍵を外したあとでも、規約に同意し直していなくても通る。登録は同意が要る', { skip }, async () => {
  for (const [user, n] of [[P.次郎, 3], [P.花子, 1], [P.花子, 2]] as const) await register(user, device(n))
  agreed = false
  assert.equal((await callApi('me/push', 'POST', { json: device(4).json })).status, 403)
  setKeys(false)
  assert.equal((await callApi('me/push', 'DELETE', { json: { all: true } })).status, 200)
  assert.deepEqual([rows(), pushOn(P.花子), pushOn(P.次郎)], [`${P.次郎} device-3`, false, true])
})

test('「メール」などの設定の API からは、スマホへの通知をオンにできない', { skip }, async () => {
  assert.deepEqual(await callApi('me/notifications', 'PATCH', { json: { email: true, push: true } }), { status: 200, body: { ok: true } })
  assert.deepEqual((await callApi('me/notifications', 'GET')).body, { email: true, push: false, match: true })
})
