// AI の提供元とモデルの決め方(純粋関数。環境変数・Models API の答えを引数で受ける)。
//
// 提供元は Anthropic だけ(#198、2026-12-09 岡本さん・代表)。規約・プライバシーポリシーに書く送り先と一致させるため、
// 鍵の有無でほかの会社に切り替わる作りは置かない。鍵(Workers の Secret `ANTHROPIC_API_KEY`)がなければ AI を使わず、
// 呼ぶ側は用途ごとの失敗の動き(分類=機微として届ける・提案=決まりの並び・訳=502・要約=残らない)に落とす。
// モデルは系統(`AI_ANTHROPIC_MODEL_FAMILY`、既定 haiku)だけを持ち、版はコードにも設定にも書かない。
//   呼ぶ前に Models API からその系統の最新を選ぶ(chooseModel。client.ts が isolate の中で一定時間持つ)。
//   Models API が読めないときだけ FALLBACK_MODELS の版に落とす(版を書くのはここだけ)。
// 系統は用途ごとに替えられる(TASK_FAMILY_ENV)。提案だけは `AI_ANTHROPIC_SUGGEST_MODEL_FAMILY`(#193)で、書かなければ上の系統を使う。
// 考える量: `AI_ANTHROPIC_EFFORT`(low・medium・high・xhigh・max。none は考えない)。書かなければ送らず、モデルの既定に任せる。
//   none(thinking: disabled)を受け付けるのは haiku で effort が high 以下のときだけ(Sonnet 5.5 以降は 400)なので、ほかの系統では送らない。
// 埋め込み(#148)は Cloudflare Workers AI(#198 の 5)。モデルは resolveEmbeddingModel、入力と答えの形は src/lib/ai/embedding.ts。
export type AiProvider = 'anthropic'
// 記録と知らせに出す用途の名前
export type AiTask = 'classify' | 'suggest' | 'translate' | 'summarize' | 'news' | 'company_need'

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
export const FALLBACK_MODELS: Readonly<Record<string, string>> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6' }
// 用途だけの系統を書く環境変数。ない用途は AI_ANTHROPIC_MODEL_FAMILY を使う
const TASK_FAMILY_ENV: Readonly<Partial<Record<AiTask, string>>> = { suggest: 'AI_ANTHROPIC_SUGGEST_MODEL_FAMILY' }

function clean(value: string | undefined): string {
  return (value ?? '').trim()
}

// 綴りの誤り(空白・記号)は null(呼ぶ側が次の決め方に落とす)
function familyFrom(value: string | undefined): string | null {
  const family = clean(value).toLowerCase()
  return /^[a-z]+$/.test(family) ? family : null
}

export function resolveAiTarget(env: Env, task?: AiTask): AiTarget | null {
  const apiKey = clean(env.ANTHROPIC_API_KEY)
  if (!apiKey) return null
  const taskEnv = task && TASK_FAMILY_ENV[task]
  const family = (taskEnv && familyFrom(env[taskEnv])) || familyFrom(env.AI_ANTHROPIC_MODEL_FAMILY) || DEFAULT_MODEL_FAMILY
  const effortRaw = clean(env.AI_ANTHROPIC_EFFORT).toLowerCase()
  const effort = (AI_EFFORTS as readonly string[]).includes(effortRaw) ? (effortRaw as AiEffort) : null
  return { provider: 'anthropic', apiKey, family, effort, thinkingDisabled: effortRaw === 'none' && family === 'haiku' }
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

// 埋め込み(支援団体の提案の候補を相談の意味で引く、#148)のモデル。Cloudflare Workers AI のモデル(@cf/…)だけを受け付け、
// Worker の AI binding(wrangler.jsonc の ai)で呼ぶので鍵は要らない(#198 の 5)。書いていない・Workers AI のモデルでなければ null で、
// 呼ぶ側は指標の重なりだけで候補を引く。
// 埋め込みはモデルが替わると比べられないので、モデルは wrangler.jsonc の vars で明示し、
// 掲載台帳の行に保存したモデル(consult_embedding_model)と同じものだけを検索する(替えるときは全件を作り直す)
export function resolveEmbeddingModel(env: Env): string | null {
  const model = clean(env.AI_EMBEDDING_MODEL)
  // 作者と名前は英数字で始まる(台帳のスクリプトはこの名前を REST の道筋に入れるので、.. などを通さない)
  return /^@cf\/[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/i.test(model) ? model : null
}
