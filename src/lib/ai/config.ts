// AI の提供元とモデルの決め方(純粋関数。環境変数・Models API の答えを引数で受ける)。
//
// 提供元は Anthropic だけ(#198、2026-12-09 岡本さん・代表)。規約・プライバシーポリシーに書く送り先と一致させるため、
// 鍵の有無でほかの会社に切り替わる作りは置かない。鍵(Workers の Secret `ANTHROPIC_API_KEY`)がなければ AI を使わず、
// 呼ぶ側は用途ごとの失敗の動き(分類=機微として届ける・提案=決まりの並び・訳=502・要約=残らない)に落とす。
// モデルは系統(`AI_ANTHROPIC_MODEL_FAMILY`、既定 haiku)だけを持ち、版はコードにも設定にも書かない。
//   呼ぶ前に Models API からその系統の最新を選ぶ(chooseModel。client.ts が isolate の中で一定時間持つ)。
//   Models API が読めないときだけ FALLBACK_MODELS の版に落とす(版を書くのはここだけ)。
// 考える量: `AI_ANTHROPIC_EFFORT`(low・medium・high・xhigh・max。none は考えない)。書かなければ送らず、モデルの既定に任せる。
//   none(thinking: disabled)を受け付けるのは haiku で effort が high 以下のときだけ(Sonnet 5.5 以降は 400)。
// 埋め込み(#148)はまだ OpenAI。次の段で Cloudflare Workers AI に移す(#198 の 5)。
export type AiProvider = 'anthropic'
// 記録と知らせに出す用途の名前
export type AiTask = 'classify' | 'suggest' | 'translate' | 'summarize' | 'news'

export const AI_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type AiEffort = (typeof AI_EFFORTS)[number]

export type AiTarget = {
  provider: AiProvider
  apiKey: string
  // モデルの系統(Models API の line。haiku・sonnet など)
  family: string
  // output_config.effort に渡す値。null なら送らない
  effort: AiEffort | null
  // true なら thinking: { type: 'disabled' } を送る(AI_ANTHROPIC_EFFORT=none)
  thinkingDisabled: boolean
}

type Env = Record<string, string | undefined>

export const DEFAULT_MODEL_FAMILY = 'haiku'
// Models API が読めないときに使う版。系統ごとに 1 つ。書いていない系統は、読めなければ AI を使わない
export const FALLBACK_MODELS: Readonly<Record<string, string>> = { haiku: 'claude-haiku-5-5' }

function clean(value: string | undefined): string {
  return (value ?? '').trim()
}

export function resolveAiTarget(env: Env): AiTarget | null {
  const apiKey = clean(env.ANTHROPIC_API_KEY)
  if (!apiKey) return null
  const familyRaw = clean(env.AI_ANTHROPIC_MODEL_FAMILY).toLowerCase()
  // 綴りの誤り(空白・記号)は既定の系統に戻す
  const family = /^[a-z]+$/.test(familyRaw) ? familyRaw : DEFAULT_MODEL_FAMILY
  const effortRaw = clean(env.AI_ANTHROPIC_EFFORT).toLowerCase()
  const effort = (AI_EFFORTS as readonly string[]).includes(effortRaw) ? (effortRaw as AiEffort) : null
  return { provider: 'anthropic', apiKey, family, effort, thinkingDisabled: effortRaw === 'none' }
}

// Models API(GET /v1/models)の 1 件のうち、モデルを選ぶのに使うところ
export type ModelListing = { id: string; line?: string | null; lifecycle?: string | null; created_at?: string | null }

// 系統の中で、新しい人が使える(lifecycle: active)いちばん新しく出たモデル。系統は id から推測せず line で見る(API の決まり)。
// 出た日が同じなら API の並び(新しい順)のまま先のもの。見つからなければ null
export function pickLatestModel(models: readonly ModelListing[], family: string): string | null {
  let best: { id: string; released: number } | null = null
  for (const m of models) {
    if (m.line !== family || m.lifecycle !== 'active' || !m.id) continue
    const t = Date.parse(m.created_at ?? '')
    const released = Number.isFinite(t) ? t : 0
    if (!best || released > best.released) best = { id: m.id, released }
  }
  return best?.id ?? null
}

// 使うモデルを決める。listing は Models API の答え(読めなかったら null)。
// fromApi: Models API で選べたか(client.ts は選べたときだけ長く持ち、落とした版は短く持ってから読み直す)
export function chooseModel(listing: readonly ModelListing[] | null, family: string): { model: string | null; fromApi: boolean } {
  const latest = listing ? pickLatestModel(listing, family) : null
  if (latest) return { model: latest, fromApi: true }
  return { model: FALLBACK_MODELS[family] ?? null, fromApi: false }
}

// 埋め込み(支援団体の提案の候補を相談の意味で引く、#148)。OpenAI の鍵と AI_EMBEDDING_MODEL があるときだけ使う。
// 埋め込みはモデルが替わると比べられないので、モデルは wrangler.jsonc の vars で明示し、
// 掲載台帳の行に保存したモデル(consult_embedding_model)と同じものだけを検索する(上げるときは全件を作り直す)
export type EmbeddingTarget = { model: string; apiKey: string; baseUrl: string }

const OPENAI_BASE_URL = 'https://api.openai.com/v1'

export function resolveEmbeddingTarget(env: Env): EmbeddingTarget | null {
  const apiKey = clean(env.OPENAI_API_KEY)
  const model = clean(env.AI_EMBEDDING_MODEL)
  if (!apiKey || !model) return null
  const baseUrl = clean(env.AI_OPENAI_BASE_URL) || OPENAI_BASE_URL
  return { model, apiKey, baseUrl: baseUrl.replace(/\/+$/, '') }
}
