import 'server-only'

// 解決した相談の要約を作って残す(運営だけが見る。プライバシーポリシーに書く)。相談文と、相談者が書いた経過は、伏せて囲んでから AI へ。
// 経過を使うのは、入口を開けている環境だけ(caseOutcomeOpen)。閉じていれば、前に書かれた経過も読まず、相談の内容だけから作る。
// 相談者と支え手のやりとり(messages)は読まない・AI に渡さない(利用者どうしの通信。通信の秘密。prompts/caseKnowledge.ts)
import { generateJson } from '@/lib/ai/client'
import { AFTER_RESPONSE_AI_TIMEOUT_MS } from './caseAi'
import { fenceConsultation } from '@/lib/aiSafety'
import { maskPii } from '@/lib/pii'
import { supabaseAdmin } from '@/lib/supabase/server'
import { SUMMARY_REFUSED_KEY, buildKnowledgePrompt, isSummaryRefused, knowledgeSchema, parseKnowledge, withSummaryRefusal } from '@/lib/ai/prompts/caseKnowledge'
import { summaryRetryWindow } from '@/lib/domain/schedule'
import { caseOutcomeOpen } from '@/lib/caseOutcomeOpen'
import { mapInBatches } from '@/lib/concurrency'
import { loadOutcome } from './caseAddenda'
import { withCurrentConsent } from './consents'
import { byIds } from './readAll'
import { consulteeWithdrew } from '@/lib/domain/visibility'

// 要約の出力の上限(考える分を含む。答えは 2〜4 文)
const SUMMARY_MAX_TOKENS = 2048
// 経過なしで頼み直すときも、応答のあとの処理(Workers が 30 秒で打ち切る)に収める。残りがこれより短ければ頼まず、毎日の処理に任せる
const SUMMARY_BUDGET_MS = 27_000
const SUMMARY_RETRY_MIN_MS = 5_000

const fenced = (text: string) => fenceConsultation(maskPii(text))

// 毎日の処理で作る要約は 1 回に 10 件まで。除く相談(同意し直していない人・退会した人の相談)があるので、多めに読んでから絞る
const DAILY_MAX = 10
const DAILY_FETCH_MAX = 1000
const DAILY_CONSENT_MAX = 100
const DAILY_CONCURRENCY = 3

type Summary = { case_id: string; source: string; reviewed_at: string | null; includes_outcome: boolean }

// 要約がある相談を、作り直してよいか。経過を使っていない AI の要約で、運営がまだ見直していないときだけ
const mayRedo = (s: Summary) => s.source === 'AI' && s.reviewed_at === null && !s.includes_outcome

// 要約を作って残せたら true。もう要約があるときは、相談者が経過を書いたあとで、作り直してよいときだけ作り直す。
// 経過つきで作れず、要約がまだないときは、経過なしの要約を残す(includes_outcome は false。断られたのでなければ、毎日の処理が経過つきで作り直す)
export async function summarizeResolvedCase(caseId: string): Promise<boolean> {
  const [{ data: existing, error: sErr }, outcome] = await Promise.all([
    supabaseAdmin.from('case_summaries').select('case_id, source, reviewed_at, includes_outcome').eq('case_id', caseId).maybeSingle<Summary>(),
    caseOutcomeOpen() ? loadOutcome(caseId) : null,
  ])
  if (sErr) throw sErr
  if (existing && !(outcome && mayRedo(existing))) return false
  const { data: c, error: cErr } = await supabaseAdmin.from('cases').select('description_free, intake_qna, ai_sdg_suggestion, consultee_withdrawn_at').eq('id', caseId).single()
  if (cErr) throw cErr
  // 相談者が退会した相談は、中身が残っていても AI に送らない(#224)
  if (consulteeWithdrew(c)) return false
  if (isSummaryRefused(c.ai_sdg_suggestion)) return false
  const intake = (c.intake_qna ?? {}) as { indicator_texts?: string[] }
  const caseText = [(intake.indicator_texts ?? []).join('、'), c.description_free].filter(Boolean).join('\n')
  if (!caseText.trim()) return false
  const startedAt = Date.now()
  const ask = async (used: typeof outcome, timeoutMs: number) => {
    const result = await generateJson('summarize', buildKnowledgePrompt(fenced(caseText), used && fenced(used.body)), { schema: knowledgeSchema(used !== null), maxTokens: SUMMARY_MAX_TOKENS, timeoutMs })
    if (!result.ok) {
      // 断られた相談には印を残し、次の日から送らない。ほかの失敗(時間切れなど)は、毎日の処理がもう一度作る
      if (result.code === 'REFUSED') {
        const { error } = await supabaseAdmin.from('cases').update({ ai_sdg_suggestion: withSummaryRefusal(c.ai_sdg_suggestion, new Date()) }).eq('id', caseId).eq('status', 'RESOLVED')
        if (error) throw error
      }
      return null
    }
    const k = parseKnowledge(result.json, used !== null)
    return k && { ...k, source: 'AI', model: `${result.provider}:${result.model}`, includes_outcome: used !== null }
  }
  let row = await ask(outcome, AFTER_RESPONSE_AI_TIMEOUT_MS)
  if (!row && outcome && !existing) {
    const left = SUMMARY_BUDGET_MS - (Date.now() - startedAt)
    if (left >= SUMMARY_RETRY_MIN_MS) row = await ask(null, Math.min(left, AFTER_RESPONSE_AI_TIMEOUT_MS))
  }
  if (!row) return false
  const { error } = await supabaseAdmin.from('case_summaries').insert({ case_id: caseId, ...row })
  if (!error) return true
  // 23505 = 同じ相談の要約がもうある(作り直し・ほかの処理が先に残した)
  if (error.code !== '23505') throw error
  if (!row.includes_outcome) return false
  // AI を待つあいだに運営が見直した要約は変えない(条件は mayRedo と同じ)
  const { data: redone, error: uErr } = await supabaseAdmin.from('case_summaries').update(row).eq('case_id', caseId).eq('source', 'AI').is('reviewed_at', null).eq('includes_outcome', false).select('case_id')
  if (uErr) throw uErr
  return (redone ?? []).length > 0
}

// 要約のない解決した相談を拾って作る(毎日の処理、#229)。自動で解決になった相談と、確定の直後の要約が失敗した相談。
// 相談者が経過を書いたのに、要約に使えていない相談も、同じ期間のあいだ作り直す
// AI に送るのは、出した人が今の規約に同意していて(withCurrentConsent)、退会していない相談だけ
export async function summarizeMissedCases(now: Date): Promise<number> {
  const window = summaryRetryWindow(now)
  const columns = 'id, owner_user_id'
  const [cases, summaries, outcomes] = await Promise.all([
    supabaseAdmin
      .from('cases')
      .select(columns)
      .eq('status', 'RESOLVED')
      .is('consultee_withdrawn_at', null)
      .gt('resolved_at', window.after)
      .lt('resolved_at', window.before)
      .is(`ai_sdg_suggestion->>${SUMMARY_REFUSED_KEY}`, null)
      .order('resolved_at', { ascending: true })
      .limit(DAILY_FETCH_MAX),
    // 要約は解決のあとに作るので、同じ期間の要約だけを見れば足りる
    supabaseAdmin.from('case_summaries').select('case_id').gt('created_at', window.after).limit(DAILY_FETCH_MAX),
    caseOutcomeOpen()
      ? supabaseAdmin.from('case_addenda').select('case_id').eq('kind', 'OUTCOME').gt('created_at', window.after).lt('created_at', window.before).order('created_at', { ascending: true }).limit(DAILY_FETCH_MAX)
      : { data: [], error: null },
  ])
  const failed = cases.error ?? summaries.error ?? outcomes.error
  if (failed) throw failed
  const done = new Set((summaries.data ?? []).map((s) => s.case_id as string))
  const written = (outcomes.data ?? []).map((o) => o.case_id as string)
  const settled = new Set((await byIds<Summary>(written, (ids) => supabaseAdmin.from('case_summaries').select('case_id, source, reviewed_at, includes_outcome').in('case_id', ids))).filter((s) => !mayRedo(s)).map((s) => s.case_id))
  const unused = await byIds<{ id: string; owner_user_id: string | null }>(written.filter((id) => !settled.has(id)), (ids) =>
    supabaseAdmin.from('cases').select(columns).in('id', ids).eq('status', 'RESOLVED').is('consultee_withdrawn_at', null).is(`ai_sdg_suggestion->>${SUMMARY_REFUSED_KEY}`, null))
  const waiting = new Map([...(cases.data ?? []).filter((c) => !done.has(c.id as string)), ...unused].map((c) => [c.id as string, c as { id: string; owner_user_id: string | null }]))
  const missed = [...waiting.values()].slice(0, DAILY_CONSENT_MAX)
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
