// LINE でログイン(#181)の決まり。実行: npm run test:units
import assert from 'node:assert/strict'
import {
  canUnlinkLine,
  deauthorizeOutcome,
  isLineOnly,
  lineIdentityOf,
  lineNoticeOf,
  LINE_PROVIDER,
  shouldOfferLineLogin,
  signLineReauthState,
  verifyLineReauthState,
  withdrawLineStep,
} from '../../src/lib/domain/lineLogin'

// ---- 「マイページ」で LINE から戻ったときの知らせ ----
const q = (v: string) => new URLSearchParams(v)
assert.equal(lineNoticeOf(q('line=linked'), q('')), 'linked')
assert.equal(lineNoticeOf(q('line=unlinked'), q('')), 'unlinked')
assert.equal(lineNoticeOf(q('line=cancelled'), q('')), 'cancelled')
assert.equal(lineNoticeOf(q('line=link'), q('')), 'suggest')
assert.equal(lineNoticeOf(q(''), q('')), null)
assert.equal(lineNoticeOf(q('line=bogus'), q('')), null)
// つなごうとした LINE がほかのアカウントのもの(ハッシュでもクエリでも)
assert.equal(lineNoticeOf(q('line=linked'), q('error=server_error&error_code=identity_already_exists')), 'inUse')
assert.equal(lineNoticeOf(q('error_code=identity_already_exists'), q('')), 'inUse')
// つなぐ途中のほかのエラーは「つなげませんでした」、それ以外の画面のエラーは知らせない
assert.equal(lineNoticeOf(q('line=linked'), q('error=access_denied')), 'failed')
assert.equal(lineNoticeOf(q('line=unlinked&error=x'), q('')), null)

// ---- ボタンを出すか: 日本からの接続・日本語の画面・前に LINE で入った端末のどれか ----
assert.equal(shouldOfferLineLogin({ country: 'JP', locale: 'en', usedLineBefore: false }), true)
assert.equal(shouldOfferLineLogin({ country: 'jp', locale: 'es', usedLineBefore: false }), true)
assert.equal(shouldOfferLineLogin({ country: null, locale: 'ja', usedLineBefore: false }), true)
assert.equal(shouldOfferLineLogin({ country: 'US', locale: 'ja', usedLineBefore: false }), true) // 海外に住む日本語の人
assert.equal(shouldOfferLineLogin({ country: 'US', locale: 'en', usedLineBefore: true }), true) // 海外から入る、前に LINE を使った人
// 海外からの接続で英語・スペイン語の画面は出さない
assert.equal(shouldOfferLineLogin({ country: 'US', locale: 'en', usedLineBefore: false }), false)
assert.equal(shouldOfferLineLogin({ country: 'MX', locale: 'es', usedLineBefore: false }), false)
// 国が分からない(手元の開発など)ときは、言語と前に使ったかだけで決める
assert.equal(shouldOfferLineLogin({ country: null, locale: 'en', usedLineBefore: false }), false)

// ---- 外せるか: ほかのログインの方法が残るときだけ ----
assert.equal(canUnlinkLine([LINE_PROVIDER, 'email']), true)
assert.equal(canUnlinkLine(['google', LINE_PROVIDER]), true)
assert.equal(canUnlinkLine([LINE_PROVIDER]), false)
assert.equal(canUnlinkLine(['email', 'google']), false) // LINE がない

// ---- LINE だけの人(メールアドレスがない) ----
assert.equal(isLineOnly([LINE_PROVIDER]), true)
assert.equal(isLineOnly([LINE_PROVIDER, 'email']), false)
assert.equal(isLineOnly(['email']), false)
assert.equal(isLineOnly([]), false)

// ---- つながっている LINE の ID ----
assert.deepEqual(
  lineIdentityOf([
    { provider: 'email', id: 'x', identity_id: 'e1' },
    { provider: LINE_PROVIDER, id: 'Uabc', identity_id: 'uuid-1', identity_data: { sub: 'Uabc' } },
  ]),
  { sub: 'Uabc', identityId: 'uuid-1' },
)
// identity_data に sub がなければ identity の id(連携先の ID)を使う
assert.deepEqual(lineIdentityOf([{ provider: LINE_PROVIDER, id: 'Udef', identity_id: 'uuid-2', identity_data: {} }]), { sub: 'Udef', identityId: 'uuid-2' })
assert.equal(lineIdentityOf([{ provider: 'email', id: 'x' }]), null)
assert.equal(lineIdentityOf(null), null)

// ---- 退会のときの LINE の扱い ----
const step = (o: Partial<Parameters<typeof withdrawLineStep>[0]>) =>
  withdrawLineStep({ lineLinked: true, lineConfigured: true, reauthenticated: false, skipLine: false, ...o })
assert.equal(step({ lineLinked: false }), 'proceed')
assert.equal(step({ lineConfigured: false }), 'proceed')
assert.equal(step({ reauthenticated: true }), 'revoke')
assert.equal(step({ reauthenticated: true, skipLine: true }), 'revoke') // 入り直せたなら取り消す
assert.equal(step({ skipLine: true }), 'proceedWithoutRevoke')
assert.equal(step({}), 'reauth') // 入り直さずに退会させない

// ---- 取り消しの答え ----
assert.equal(deauthorizeOutcome(204), 'revoked')
assert.equal(deauthorizeOutcome(400), 'alreadyRevoked') // 本人が LINE のアプリで外した・前に取り消した
assert.equal(deauthorizeOutcome(401), 'failed')
assert.equal(deauthorizeOutcome(500), 'failed')

// ---- 入り直しの state(Web Crypto は非同期なので main の中で) ----
async function main() {
  const key = 'test-key'
  const now = 1_800_000_000
  const token = await signLineReauthState({ uid: 'user-1', action: 'withdraw', eraseContents: true, exp: now + 600 }, key)
  assert.deepEqual(await verifyLineReauthState(token, key, now), { uid: 'user-1', action: 'withdraw', eraseContents: true, exp: now + 600 })
  // 「相談の内容も消す」を選んだかを、LINE へ行って戻るあいだ運ぶ(#224)。選んだかが分からない退会は通さない
  const kept = await signLineReauthState({ uid: 'user-1', action: 'withdraw', eraseContents: false, exp: now + 600 }, key)
  assert.deepEqual(await verifyLineReauthState(kept, key, now), { uid: 'user-1', action: 'withdraw', eraseContents: false, exp: now + 600 })
  for (const eraseContents of [undefined, 'true', 1, null]) {
    assert.equal(await verifyLineReauthState(await signLineReauthState({ uid: 'user-1', action: 'withdraw', eraseContents: eraseContents as never, exp: now + 600 }, key), key, now), null)
  }
  const unlink = await signLineReauthState({ uid: 'user-1', action: 'unlink', exp: now + 600 }, key)
  assert.deepEqual(await verifyLineReauthState(unlink, key, now), { uid: 'user-1', action: 'unlink', exp: now + 600 })
  // 期限切れ
  assert.equal(await verifyLineReauthState(token, key, now + 601), null)
  // 別の鍵(別の環境・チャネル)
  assert.equal(await verifyLineReauthState(token, 'other-key', now), null)
  // 本文の書き換え(別の人・別の操作にすり替える)
  const [, sig] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ uid: 'user-2', action: 'withdraw', exp: now + 600 })).toString('base64url')
  assert.equal(await verifyLineReauthState(`${forged}.${sig}`, key, now), null)
  // 形の崩れたもの
  assert.equal(await verifyLineReauthState('', key, now), null)
  assert.equal(await verifyLineReauthState('abc', key, now), null)
  assert.equal(await verifyLineReauthState(`${token}.extra`, key, now), null)
  assert.equal(await verifyLineReauthState('a+b.c/d', key, now), null)
  // 知らない操作は通さない(署名が正しくても)
  const odd = await signLineReauthState({ uid: 'user-1', action: 'delete' as never, exp: now + 600 }, key)
  assert.equal(await verifyLineReauthState(odd, key, now), null)
  // 鍵が空なら作らない・通さない
  await assert.rejects(() => signLineReauthState({ uid: 'u', action: 'unlink', exp: now + 1 }, ''))
  assert.equal(await verifyLineReauthState(token, '', now), null)

  console.log('lineLogin: ok')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
