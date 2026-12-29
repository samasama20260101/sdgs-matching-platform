// スマホへの通知(Web Push)を使える環境か。鍵の 3 つ(Worker の Secret の WEB_PUSH_VAPID_*)が正しい形でそろっているときだけ、鍵を返す。
// 入口はこの 1 つだけ: 送信・画面の行・ログアウトの後始末・manifest の display が、すべてこの値で決まる(入れる手順は docs/operations.md §5.10)。
// 形が違うときも「無い」とみなす(ホーム画面から開いたときの動きだけ変わって、通知が 1 通も届かない、という状態にしない)。
// 画面は /api/me の webPush を見る
export type WebPushKeys = { publicKey: string; privateKey: string; subject: string }

// 公開鍵は、圧縮していない P-256 の点(先頭が 0x04 の 65 バイト)。秘密鍵は 32 バイト。どちらも base64url
const PUBLIC_KEY = /^B[\w-]{86}$/
const PRIVATE_KEY = /^[\w-]{43}$/
// ブラウザの会社が、送り手に連絡するときの宛先
const SUBJECT = /^(?:https:\/\/|mailto:)\S+$/

export function webPushKeys(env: Record<string, string | undefined> = process.env): WebPushKeys | null {
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? ''
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() ?? ''
  const subject = env.WEB_PUSH_VAPID_SUBJECT?.trim() ?? ''
  return PUBLIC_KEY.test(publicKey) && PRIVATE_KEY.test(privateKey) && SUBJECT.test(subject) ? { publicKey, privateKey, subject } : null
}
