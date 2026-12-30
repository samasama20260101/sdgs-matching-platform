// メールのコードを待っている状態。コードを見にメールのアプリへ移っているあいだに、画面が読み直されたりアプリが終了されたりしても、コードの入力欄から続けられるようにする。
// 置くのは送ったアドレスと時刻だけ(コードは置かない)。置き場所は端末の localStorage(src/lib/client/pendingCode.ts)にし、ログインした・アドレスを変える・ログアウトした・期限が過ぎたら消す
export const PENDING_CODE_KEY = 'samasama.emailCode'
// コードの有効期限。ops/supabase-auth の otp_expiry と同じ(単体テストが突き合わせる)
export const EMAIL_CODE_TTL_MS = 10 * 60 * 1000

export type PendingCode = { email: string; sentAt: number }

export function parsePendingCode(raw: string | null, now: number): PendingCode | null {
  if (!raw) return null
  try {
    const { email, sentAt } = JSON.parse(raw) as { email?: unknown; sentAt?: unknown }
    if (typeof email !== 'string' || !email || typeof sentAt !== 'number') return null
    // 時計がずれて未来になっているものも捨てる
    return sentAt <= now && now - sentAt < EMAIL_CODE_TTL_MS ? { email, sentAt } : null
  } catch {
    return null
  }
}

// もう一度送れるまでの残りの秒数
export const resendWait = (pending: PendingCode, now: number, seconds: number): number => Math.max(0, seconds - Math.floor((now - pending.sentAt) / 1000))
