import 'server-only'

// 相談の分類(AI、#133)。相談を届けるとき、保存する前に、決まった選択肢から指標を選び、緊急・機微を判定し、題を付ける。
// 相談文は maskPii で伏せ、fenceConsultation で囲んでから渡す(AGENTS.md)。AI は generateJson だけから呼ぶ。
// 大項目は AI が選んだ指標からサーバーが決め、緊急・機微は書いた言葉と年齢を下限にする(src/lib/domain/intake.ts・sensitivity.ts)。
// AI が使えない・時間切れ・断り・出力の上限での打ち切り・壊れた応答のときは ok: false を返し、届ける API は機微として扱う。
// 届けたときに分類できなかった相談は、毎日の処理(reclassifyCase)が分類し直す(上げる方向だけ)。
// 断られた相談(#198)は呼び直しても断られやすいので、記録(classificationRecordFor の REFUSED)を残して毎日の分類し直しから外す。
// 相談者が書き足したとき(#193)は、書き足しの API が書き足しを合わせて分類し直す(上げる方向だけ。intake.ts の raiseWithAddendum)
import { generateJson } from '@/lib/ai/client'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { caseBodyForAi, optionsFor, raiseWithAi, type SubjectType } from '@/lib/domain/intake'
import { normalizeReasons } from '@/lib/domain/sensitivity'
import { consulteeWithdrew } from '@/lib/domain/visibility'
import { buildClassifyPrompt, classificationRecordFor, classificationSchema, parseClassification, type CaseClassification } from '@/lib/ai/prompts/classifyCase'
import { loadAddenda } from './caseAddenda'

// 届ける画面で待たせる長さの上限。これを超えたら機微として届ける(相談は失わない)
export const CLASSIFY_TIMEOUT_MS = 15_000
// 応答のあと(after)や毎日の処理で呼ぶ AI の待ち時間。Workers の 30 秒の打ち切りに収まる長さ
export const AFTER_RESPONSE_AI_TIMEOUT_MS = 20_000
// 分類の出力の上限(考える分を含む)。12-09 の試験で Haiku の low は平均 300(題・指標 3 つ・理由)
const CLASSIFY_MAX_TOKENS = 4096

export type ClassifyResult =
  | ({ ok: true; provider: string; model: string } & CaseClassification)
  | { ok: false; code: 'NOT_CONFIGURED' | 'REQUEST_FAILED' | 'INVALID_JSON' | 'INVALID_SHAPE' | 'REFUSED' | 'TRUNCATED'; provider?: string; model?: string; category?: string | null }

export async function classifyConsultation(subject: SubjectType, body: string, timeoutMs = CLASSIFY_TIMEOUT_MS): Promise<ClassifyResult> {
  const options = optionsFor(subject)
  const prompt = buildClassifyPrompt({ subject, fencedText: fenceConsultation(maskPii(body)), options: options.map((o) => ({ id: o.id, text: o.text })) })
  const result = await generateJson('classify', prompt, { schema: classificationSchema(options.map((o) => o.id)), maxTokens: CLASSIFY_MAX_TOKENS, timeoutMs })
  if (!result.ok) return { ok: false, code: result.code, provider: result.provider, model: result.model, category: result.category }
  const parsed = parseClassification(result.json, new Set(options.map((o) => o.id)))
  if (!parsed) {
    console.error('[caseAi] classification had an unexpected shape')
    return { ok: false, code: 'INVALID_SHAPE', provider: result.provider, model: result.model }
  }
  return { ok: true, provider: result.provider, model: result.model, ...parsed }
}

// 届けたときに分類できなかった相談を、あとで分類する。分類して書き込めたら true
export async function reclassifyCase(caseId: string): Promise<boolean> {
  const { data: c, error } = await supabaseAdmin
    .from('cases')
    .select('id, subject_type, description_free, intake_qna, ai_sdg_suggestion, urgency, sensitive_reasons, consultee_withdrawn_at')
    .eq('id', caseId)
    .single()
  if (error) throw error
  // 相談者が退会した相談は、中身が残っていても AI に送らない(#224)
  if (c.ai_sdg_suggestion || consulteeWithdrew(c)) return false

  const subject = c.subject_type as SubjectType
  const intake = (c.intake_qna ?? {}) as Record<string, unknown> & { indicators?: string[]; since?: string | null; wish?: string | null }
  // 書き足し(#193)があれば合わせて分類する
  const addenda = await loadAddenda(caseId)
  const body = caseBodyForAi({ description: c.description_free, since: intake.since, wish: intake.wish, addenda: addenda.map((a) => a.body) })
  const result = await classifyConsultation(subject, body, AFTER_RESPONSE_AI_TIMEOUT_MS)
  if (!result.ok) {
    // 断られた相談は記録を残し、次の日から拾わない(ほかの失敗は null のまま。次の日にまた分類し直す)
    const refused = classificationRecordFor(result, new Date(), { addenda: addenda.length, current: null })
    if (refused) {
      const { error: markError } = await supabaseAdmin.from('cases').update({ ai_sdg_suggestion: refused }).eq('id', caseId).is('ai_sdg_suggestion', null)
      if (markError) throw markError
    }
    return false
  }

  const raised = raiseWithAi({
    subject,
    currentIndicatorIds: intake.indicators ?? [],
    urgency: c.urgency as string | null,
    reasons: normalizeReasons(c.sensitive_reasons),
    ai: { indicatorIds: result.indicators.map((i) => i.id), urgent: result.urgent, sensitive: result.sensitive },
  })
  const texts = new Map(optionsFor(subject).map((o) => [o.id, o.text]))
  const filled = (intake.indicators ?? []).length === 0 && raised.indicatorIds.length > 0
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('cases')
    .update({
      ...(result.title ? { title: result.title } : {}),
      urgency: raised.urgency,
      is_sensitive: raised.isSensitive,
      sensitive_reasons: raised.sensitiveReasons,
      ai_sdg_suggestion: classificationRecordFor(result, new Date(), { addenda: addenda.length }),
      ...(filled ? { intake_qna: { ...intake, indicators: raised.indicatorIds, indicator_texts: raised.indicatorIds.map((id) => texts.get(id) ?? id), indicator_source: 'AI' } } : {}),
    })
    .eq('id', caseId)
    .is('ai_sdg_suggestion', null)
    .select('id')
    .maybeSingle()
  if (updateError) throw updateError
  if (!updated) return false

  const aiIndicators = result.indicators.filter((i) => raised.aiIndicatorIds.includes(i.id))
  if (aiIndicators.length > 0) {
    const { error: ciError } = await supabaseAdmin.from('case_indicators').upsert(
      aiIndicators.map((i) => ({ case_id: caseId, indicator_code: i.id, source: 'AI', status: 'PROPOSED', confidence: i.confidence, reason: i.reason })),
      { onConflict: 'case_id,indicator_code,source', ignoreDuplicates: true },
    )
    if (ciError) console.error('[caseAi] case_indicators:', ciError)
  }
  return true
}
