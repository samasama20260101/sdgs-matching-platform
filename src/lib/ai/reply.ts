// Anthropic の応答(Messages API の Message)から答えの文を取り出す(純粋関数。テストする)。
// SDK を import するのは client.ts だけなので、ここは使うところだけの形で受ける(SDK の Message はこの形に合う。合わなくなれば client.ts の型検査が落ちる)。
//
// - 答えの文は content のうち text の部分をつないだもの。先頭に thinking(考えた跡。中身は空)が来ることがあるので、種類で見る
// - 断り(stop_reason: refusal)と出力の上限での打ち切り(max_tokens)は失敗。構造化出力でも、このときは形が崩れうる(API の決まり)。
//   呼ぶ側は用途ごとの失敗の動きに乗せる。断りは呼び直しても同じ答えになりやすいので、分類では印を残す(#198)
// - それ以外の止まり方(tool_use・pause_turn など。ツールを渡していないので本来は来ない)も失敗にする
export type ReplyLike = {
  model: string
  stop_reason: string | null
  stop_details?: { category?: string | null } | null
  content: ReadonlyArray<{ type: string; text?: string }>
}

export type ReadReply =
  | { ok: true; text: string; model: string }
  | { ok: false; code: 'REFUSED'; model: string; category: string | null }
  | { ok: false; code: 'TRUNCATED'; model: string }
  | { ok: false; code: 'UNEXPECTED_STOP'; model: string; stopReason: string | null }

export function readReply(message: ReplyLike): ReadReply {
  const model = message.model
  switch (message.stop_reason) {
    case 'end_turn':
      return { ok: true, model, text: message.content.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('') }
    case 'refusal':
      return { ok: false, code: 'REFUSED', model, category: message.stop_details?.category ?? null }
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return { ok: false, code: 'TRUNCATED', model }
    default:
      return { ok: false, code: 'UNEXPECTED_STOP', model, stopReason: message.stop_reason }
  }
}
