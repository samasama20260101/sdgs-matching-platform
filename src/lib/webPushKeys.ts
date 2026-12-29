// スマホへの通知(Web Push)を使える環境か。鍵の 3 つ(Worker の Secret の WEB_PUSH_VAPID_*)が正しい組でそろっているときだけ、鍵を返す。
// 入口はこの 1 つだけ: 送信・画面の行・ログアウトの後始末・manifest の display が、すべてこの値で決まる(入れる手順は docs/operations.md §5.10)。
// 形や組が違うときも「無い」とみなす(ホーム画面から開いたときの動きだけ変わって、通知が 1 通も届かない、という状態にしない)。
// 画面は /api/me の webPush を見る
import { createECDH } from 'node:crypto'

export type WebPushKeys = { publicKey: string; privateKey: string; subject: string }

// 公開鍵は、圧縮していない P-256 の点(先頭が 0x04 の 65 バイト)。秘密鍵は 32 バイト。どちらも base64url
const PUBLIC_KEY = /^B[\w-]{86}$/
const PRIVATE_KEY = /^[\w-]{43}$/
// ブラウザの会社が、送り手に連絡するときの宛先
const SUBJECT = /^(?:https:\/\/|mailto:)\S+$/

// 秘密鍵から作った公開鍵と同じか。組違いと、曲線の上にない点をはじく(ブラウザの会社が、すべての通知を断る)
function isPair(publicKey: string, privateKey: string): boolean {
  try {
    const ecdh = createECDH('prime256v1')
    ecdh.setPrivateKey(privateKey, 'base64url')
    return ecdh.getPublicKey('base64url') === publicKey
  } catch {
    return false
  }
}

function read([publicKey, privateKey, subject]: string[]): WebPushKeys | null {
  if (![publicKey, privateKey, subject].some(Boolean)) return null
  if (PUBLIC_KEY.test(publicKey) && PRIVATE_KEY.test(privateKey) && SUBJECT.test(subject) && isPair(publicKey, privateKey)) return { publicKey, privateKey, subject }
  console.warn('[webPush] 鍵がそろっていないか、形か組が違うので、スマホへの通知を使いません')
  return null
}

// 画面を開くたびに呼ばれるので、同じ値なら確かめ直さない(警告も 1 回だけ)
let last: { values: string; keys: WebPushKeys | null } | null = null

export function webPushKeys(env: Record<string, string | undefined> = process.env): WebPushKeys | null {
  const list = [env.WEB_PUSH_VAPID_PUBLIC_KEY, env.WEB_PUSH_VAPID_PRIVATE_KEY, env.WEB_PUSH_VAPID_SUBJECT].map((v) => v?.trim() ?? '')
  const values = list.join('\n')
  if (last?.values !== values) last = { values, keys: read(list) }
  return last.keys
}
