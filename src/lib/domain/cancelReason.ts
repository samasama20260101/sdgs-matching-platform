// 相談者が相談を取り消す理由(#241、2026-12-25 の会議。純粋関数)。
//   - 理由を 1 つ選ぶ(必須)。文章は書かなくてもよい。文章まで求めると、取り消せないまま残るおそれがあるため
//   - 読めるのは運営だけ(/admin/cases/[id])。支え手・コーディネーターには返さず、AI にも送らない。
//     支え手には、やりとりに「相談が取り消されました」と出るだけ(systemMessages の cancelled)。scripts/tests/cancelReason.test.ts が見る
//   - 退会したときは、選んだ理由は残し、文章は相談の本文と同じに扱う(migrations/v2_30)
// 値と字数は DB の CHECK(migrations/v2_30)と同じ。どちらかを変えるときは両方を直す(単体テストが突き合わせる)
export const CANCEL_REASONS = ['SOLVED_ELSEWHERE', 'NO_MATCH', 'NO_REPLY', 'NOT_NOW', 'OTHER'] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]

export const CANCEL_NOTE_MAX_CHARS = 500

// 送られてきた理由を確かめる。選んでいない・知らない値・文章が長すぎるときは null(API が断る)。
// 文章は前後の空白を除き、空なら null にする。字数は JavaScript の length で数えるので、ここを通れば DB の CHECK も通る
export function parseCancelReason(reason: unknown, note: unknown): { reason: CancelReason; note: string | null } | null {
  const picked = CANCEL_REASONS.find((r) => r === reason)
  if (!picked) return null
  if (note === undefined || note === null) return { reason: picked, note: null }
  if (typeof note !== 'string') return null
  const text = note.trim()
  if (text.length > CANCEL_NOTE_MAX_CHARS) return null
  return { reason: picked, note: text || null }
}
