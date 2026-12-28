// お知らせ AI 下書き(サーバー専用)。材料から AI がタイトルと本文を作る(提供元は src/lib/ai/config.ts)。
// 材料の連絡先などは buildNewsDraftPrompt の中で伏せる。伏せた数は運営の画面に出す。
// 失敗しても投稿には影響しない(下書きが返らないだけ。書き手は手で書ける)。
import 'server-only'

import { generateJson, isAiConfigured } from '@/lib/ai/client'
import { NEWS_TITLE_MAX, NEWS_BODY_MAX, type NewsCategory } from '@/lib/constants/news'
import { confirmHiddenParts, type HiddenCounts } from '@/lib/news/draftMask'
import { NEWS_DRAFT_SCHEMA, buildNewsDraftPrompt, type NewsDraft, type NewsDraftMaterials } from '@/lib/news/draftPrompt'

// 下書きの出力の上限(考える分を含む。本文は長くて 600 字ほど)
const NEWS_MAX_TOKENS = 8192

export type NewsDraftResult =
  | { ok: true; draft: NewsDraft; hidden: HiddenCounts }
  | { ok: false; code: 'NO_API_KEY' | 'EMPTY_MATERIALS' | 'GENERATION_FAILED' }

export async function generateNewsDraft(category: NewsCategory, materials: NewsDraftMaterials, externalUrl?: string): Promise<NewsDraftResult> {
  if (!isAiConfigured()) return { ok: false, code: 'NO_API_KEY' }

  const prompt = buildNewsDraftPrompt(category, materials, externalUrl)
  if (!prompt) return { ok: false, code: 'EMPTY_MATERIALS' }

  try {
    const result = await generateJson('news', { system: prompt.system, user: prompt.user }, { schema: NEWS_DRAFT_SCHEMA, maxTokens: NEWS_MAX_TOKENS })
    if (!result.ok) return { ok: false, code: 'GENERATION_FAILED' }
    const parsed = result.json as { title?: unknown; body?: unknown }
    if (typeof parsed.title !== 'string' || typeof parsed.body !== 'string') {
      return { ok: false, code: 'GENERATION_FAILED' }
    }
    const title = confirmHiddenParts(parsed.title).trim().slice(0, NEWS_TITLE_MAX)
    const body = confirmHiddenParts(parsed.body).replace(/\r\n?/g, '\n').trim().slice(0, NEWS_BODY_MAX)
    if (!title || !body) return { ok: false, code: 'GENERATION_FAILED' }
    return { ok: true, draft: { title, body }, hidden: prompt.hidden }
  } catch (error) {
    console.error('[newsDraft] generate error:', error)
    return { ok: false, code: 'GENERATION_FAILED' }
  }
}
