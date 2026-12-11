// AI に渡す指示文の形と、答えの JSON の形(純粋関数。server-only にしない: 単体で検証できるように)。
// 指示は system、相談文などの読む対象は user に分ける(#198。相談文に仕込まれた指示に強くなり、指示の部分を使い回せる)。
// 答えの形は Anthropic の構造化出力(output_config.format の json_schema)で強制する。
// 構造化出力は数の範囲・文字数・配列の長さ(maxItems)を縛れないので、それは各プロンプトの読み取り(parse*)で見る
export type AiPrompt = { system: string; user: string }

export type JsonSchema = { [key: string]: unknown }

// 構造化出力の決まり: オブジェクトは additionalProperties: false が要る。省ける項目は数に上限があるので、すべて required にする
export function strictObject(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
