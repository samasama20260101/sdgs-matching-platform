import 'server-only'

// 解決した相談の要約を作って残す(運営だけが見る。プライバシーポリシーに書く)。相談文は伏せて囲んでから AI へ。
// 相談者と支え手のやりとり(messages)は読まない・AI に渡さない(利用者どうしの通信。通信の秘密。prompts/caseKnowledge.ts)
import { generateJson } from '@/lib/ai/client'
import { AFTER_RESPONSE_AI_TIMEOUT_MS } from './caseAi'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { KNOWLEDGE_SCHEMA, SUMMARY_REFUSED_KEY, buildKnowledgePrompt, isSummaryRefused, parseKnowledge, withSummaryRefusal } from '@/lib/ai/prompts/caseKnowledge'
import { summaryRetryWindow } from '@/lib/domain/schedule'
import { mapInBatches } from '@/lib/concurrency'
import { withCurrentConsent } from './consents'
import { consulteeWithdrew } from '@/lib/domain/visibility'

// 要約の出力の上限(考える分を含む。答えは 2〜4 文)
const SUMMARY_MAX_TOKENS = 2048

// 毎日の処理で作る要約は 1 回に 10 件まで。除く相談(同意し直していない人・退会した人の相談)があるので、多めに読んでから絞る
const DAILY_MAX = 10
const DAILY_FETCH_MAX = 1000
const DAILY_CONSENT_MAX = 100
const DAILY_CONCURRENCY = 3

// 要約を作って残せたら true
export async function summarizeResolvedCase(caseId: string): Promise<boolean> {
  const { data: existing } = await supabaseAdmin.from('case_summaries').select('case_id').eq('case_id', caseId).maybeSingle()
  if (existing) return false
  const { data: c, error: cErr } = await supabaseAdmin.from('cases').select('description_free, intake_qna, ai_sdg_suggestion, consultee_withdrawn_at').eq('id', caseId).single()
  if (cErr) throw cErr
  // 相談者が退会した相談は、中身が残っていても AI に送らない(#224)
  if (consulteeWithdrew(c)) return false
  if (isSummaryRefused(c.ai_sdg_suggestion)) return false
  const intake = (c.intake_qna ?? {}) as { indicator_texts?: string[] }
  const caseText = [(intake.indicator_texts ?? []).join('、'), c.description_free].filter(Boolean).join('\n')
  if (!caseText.trim()) return false
  const result = await generateJson('summarize', buildKnowledgePrompt(fenceConsultation(maskPii(caseText))), { schema: KNOWLEDGE_SCHEMA, maxTokens: SUMMARY_MAX_TOKENS, timeoutMs: AFTER_RESPONSE_AI_TIMEOUT_MS })
  if (!result.ok) {
    // 断られた相談には印を残し、次の日から送らない。ほかの失敗(時間切れなど)は、毎日の処理がもう一度作る
    if (result.code === 'REFUSED') {
      const { error } = await supabaseAdmin.from('cases').update({ ai_sdg_suggestion: withSummaryRefusal(c.ai_sdg_suggestion, new Date()) }).eq('id', caseId).eq('status', 'RESOLVED')
      if (error) throw error
    }
    return false
  }
  const k = parseKnowledge(result.json)
  if (!k) return false
  const { error } = await supabaseAdmin.from('case_summaries').insert({ case_id: caseId, ...k, source: 'AI', model: `${result.provider}:${result.model}` })
  // 23505 = 同じ相談の要約を、ほかの処理が先に残した
  if (error && error.code !== '23505') throw error
  return !error
}

// 要約のない解決した相談を拾って作る(毎日の処理、#229)。自動で解決になった相談と、確定の直後の要約が失敗した相談。
// AI に送るのは、出した人が今の規約に同意していて(withCurrentConsent)、退会していない相談だけ
export async function summarizeMissedCases(now: Date): Promise<number> {
  const window = summaryRetryWindow(now)
  const [cases, summaries] = await Promise.all([
    supabaseAdmin
      .from('cases')
      .select('id, owner_user_id')
      .eq('status', 'RESOLVED')
      .is('consultee_withdrawn_at', null)
      .gt('resolved_at', window.after)
      .lt('resolved_at', window.before)
      .is(`ai_sdg_suggestion->>${SUMMARY_REFUSED_KEY}`, null)
      .order('resolved_at', { ascending: true })
      .limit(DAILY_FETCH_MAX),
    // 要約は解決のあとに作るので、同じ期間の要約だけを見れば足りる
    supabaseAdmin.from('case_summaries').select('case_id').gt('created_at', window.after).limit(DAILY_FETCH_MAX),
  ])
  const failed = cases.error ?? summaries.error
  if (failed) throw failed
  const done = new Set((summaries.data ?? []).map((s) => s.case_id as string))
  const missed = (cases.data ?? []).filter((c) => !done.has(c.id as string)).slice(0, DAILY_CONSENT_MAX)
  const targets = (await withoutWithdrawnOwners(await withCurrentConsent(missed))).slice(0, DAILY_MAX)
  const made = await mapInBatches(targets, DAILY_CONCURRENCY, async (c) => {
    try {
      return await summarizeResolvedCase(c.id as string)
    } catch (e) {
      console.error('[caseKnowledge] summarize:', e)
      return false
    }
  })
  return made.filter(Boolean).length
}

// 退会した人の相談を除く(同意の記録は退会しても残るので、同意だけでは除けない)。読めないときは送らない
async function withoutWithdrawnOwners<T extends { owner_user_id: string | null }>(cases: readonly T[]): Promise<T[]> {
  const owners = [...new Set(cases.flatMap((c) => (c.owner_user_id ? [c.owner_user_id] : [])))]
  if (owners.length === 0) return [...cases]
  const { data, error } = await supabaseAdmin.from('users').select('id').in('id', owners).is('withdrawn_at', null)
  if (error) throw error
  const active = new Set((data ?? []).map((u) => u.id as string))
  return cases.filter((c) => c.owner_user_id === null || active.has(c.owner_user_id))
}
