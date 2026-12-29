// 同じ送信を 2 回受けないための決まり(純粋関数)。
//   - 保存のあとで返事が端末に届かないと、画面は「届けられませんでした」と出し、人はもう一度押す。そのとき 2 件目を作らず、1 回目の結果を返す
//   - 画面は送信ごとに印(UUID)を付け、受け付けられるまで同じ印で送る(src/lib/client/submission.ts)
//   - サーバーは、印・送った人・中身を合わせたものを 1 回の送信とみなす。書き直してから送ったものは別の送信なので、直した文が黙って捨てられることはない
//   - 印のない送信(前から開いていた画面)は、これまでどおり受ける
export const SUBMISSION_HEADER = 'Idempotency-Key'

export type SubmissionKind = 'case' | 'proxy' | 'message' | 'inquiry' | 'addendum' | 'recruitment' | 'recruitment-message' | 'handover'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseSubmissionId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null
}

// 同じ送信かどうかを見分ける材料。content は、確かめ終えた入力(項目の並びが決まっているもの)を渡す
export function submissionMaterial(s: { kind: SubmissionKind; submissionId: string; actorId: string | null; content: unknown }): string {
  return JSON.stringify([s.kind, s.submissionId, s.actorId, s.content])
}
