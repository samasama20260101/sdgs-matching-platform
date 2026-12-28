// 毎日の自動処理(JST 2:00。Cloudflare の Cron Triggers。wrangler.jsonc と worker/index.ts)。v2.0:
// 1. 支え手の解決の報告から 14 日たった支援中の相談 → 解決。社会貢献の記録は手で確定したときと同じ関数で付ける
//    (v1 の「自動で解決になった相談にはバッジが付かない」課題の手当て)
// 2. 解決の報告がなく、最後の動きから 30 日たった支援中の相談 → 終了
// 2.5. いま支えられない団体(止めた・閉じた・契約が終わった)の、まだ選ばれていない申し出を取り下げる(#212)。相談を「申し出待ち」に戻すので、3 より先に行う
// 3. 24 時間申し出のない受付中の相談 → コーディネーターの一覧に回す印(escalated_at)を付け、運営に件数と番号を知らせる。
//    申し出がなくなった相談は、DB が印を外し(v2_36 の settle_unsupported_cases)、その直後にも同じ処理(unmatchedCases.ts)が動く。そこで漏れたものはここで拾う
// 3.5. 退会のときに消せなかった Auth のアカウント(メールアドレス)と Storage のファイルを消し直す(#224)
// 3.6. 手伝いの募集(#242)で、退会・利用停止・団体の停止で取り消しになったことを、まだ知らせていない人と団体に知らせる
// 3.65. 手伝いの日から 3 日たっても、来てくれたかの確定が残っている募集を、団体に 1 度だけ知らせる(#242)
// 3.7. 手伝いの日から 90 日たった募集の、応募の写しとやりとりを消す(#242)
// 4. 届けたときに AI で分類できなかった相談を分類し直す(緊急・機微は上げる方向だけ)。
//    規約が変わったあと、まだ同意し直していない人の相談は AI に送らない(4 と 5。同意したあとの回で拾う)。
//    AI に断られた相談は断りの記録(ai_sdg_suggestion の kind REFUSED、#198)があるので拾わない(毎日呼んでも断られやすい)
// 5. 提案(#138)を作り終えていない相談を作る(届けた直後・書き足した直後の処理が落ちたもの)
// 6. 回数の上限の古い行(2 日より前)を消す(v2_12)
// 7. 解決したのに要約のない相談(自動で解決になった・確定の直後に失敗した)の要約を作る(#229)。1 回に 10 件まで。
//    AI を待つうちに処理が打ち切られても 1〜6 に響かないよう、最後に行う。断られた相談は印があるので送り直さない
// 提案が 0 件だった相談を毎日作り直すこと(#143)は 2026-12-09 にやめた(#193、岡本さん)。0 件の相談は、相談者が書き足したときに作り直す
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { isValidCronAuthorization } from '@/lib/api/cronAuth'
import { reclassifyCase } from '@/lib/server/caseAi'
import { generateSuggestions } from '@/lib/server/suggestions'
import { autoCloseCutoffs } from '@/lib/domain/schedule'
import { mapInBatches } from '@/lib/concurrency'
import { withCurrentConsent } from '@/lib/server/consents'
import { pruneRateLimitHits } from '@/lib/server/rateLimit'
import { summarizeMissedCases } from '@/lib/server/caseKnowledge'
import { withdrawOffersOfUnableOrganizations } from '@/lib/server/offerStanding'
import { eraseFinishedRecruitments } from '@/lib/server/recruitmentCleanup'
import { sendRecruitmentNotices, sendSettleReminders } from '@/lib/server/recruitmentNotices'
import { retryWithdrawalLeftovers } from '@/lib/server/withdraw'
import { escalateSoon, escalateUnmatchedCases } from '@/lib/server/unmatchedCases'

// 1 回の実行で扱う件数の上限と、同時に進める件数。残りは次の日に回る(相談が積もっても 1 回が長くなりすぎない)
const CRON_BATCH_MAX = 200
const CRON_CONCURRENCY = 5
const CLASSIFY_CONCURRENCY = 3
// AI に送り直す相談は 1 回に 10 件まで。規約に同意し直していない人の相談を除くので、多めに読んでから絞る
const AI_BATCH_MAX = 10
const AI_FETCH_MAX = 100

type CaseRef = { id: string; owner_user_id: string | null; assignee_user_id: string | null; updated_at: string; created_at: string }

async function systemMessage(c: CaseRef, key: string) {
  const sender = c.assignee_user_id ?? c.owner_user_id
  if (!sender) return
  await supabaseAdmin.from('messages').insert({ case_id: c.id, sender_user_id: sender, message_type: 'SYSTEM', content: JSON.stringify({ key, params: {} }) })
}

export async function GET(request: Request) {
  if (!isValidCronAuthorization(request.headers.get('Authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const cut = autoCloseCutoffs(new Date())

  // 1. 自動の解決
  const { data: reported, error: reportedError } = await supabaseAdmin
    .from('cases')
    .select('id, owner_user_id, assignee_user_id, updated_at, created_at')
    .eq('status', 'MATCHED')
    .not('supporter_resolved_at', 'is', null)
    .lt('supporter_resolved_at', cut.autoResolveBefore)
    .order('supporter_resolved_at', { ascending: true })
    .limit(CRON_BATCH_MAX)
  if (reportedError) {
    console.error('[cron] reported fetch:', reportedError)
    return NextResponse.json({ error: 'fetch failed' }, { status: 500 })
  }
  const resolvedFlags = await mapInBatches((reported ?? []) as CaseRef[], CRON_CONCURRENCY, async (c) => {
    const { data: updated } = await supabaseAdmin
      .from('cases')
      .update({ status: 'RESOLVED', resolved_at: new Date().toISOString() })
      .eq('id', c.id)
      .eq('status', 'MATCHED')
      .select('id')
      .maybeSingle()
    if (!updated) return false
    const { error } = await supabaseAdmin.rpc('record_case_resolution', { p_case_id: c.id })
    if (error) console.error('[cron] record:', c.id, error)
    await systemMessage(c, 'autoResolved')
    return true
  })
  const resolved = resolvedFlags.filter(Boolean).length

  // 2. 動きのない支援中の相談を終える
  const { data: matched, error: matchedError } = await supabaseAdmin
    .from('cases')
    .select('id, owner_user_id, assignee_user_id, updated_at, created_at')
    .eq('status', 'MATCHED')
    .is('supporter_resolved_at', null)
    .lt('updated_at', cut.inactiveBefore)
    .order('updated_at', { ascending: true })
    .limit(CRON_BATCH_MAX)
  if (matchedError) console.error('[cron] matched fetch:', matchedError)
  const closedFlags = await mapInBatches((matched ?? []) as CaseRef[], CRON_CONCURRENCY, async (c) => {
    const { data: last } = await supabaseAdmin.from('messages').select('created_at').eq('case_id', c.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (last && last.created_at >= cut.inactiveBefore) return false
    const { data: updated } = await supabaseAdmin.from('cases').update({ status: 'CLOSED' }).eq('id', c.id).eq('status', 'MATCHED').select('id').maybeSingle()
    if (!updated) return false
    await systemMessage(c, 'autoClosed')
    return true
  })
  const closed = closedFlags.filter(Boolean).length

  // 2.5. いま支えられない団体の申し出を取り下げる
  const { withdrawn } = await withdrawOffersOfUnableOrganizations().catch((e: unknown) => { console.error('[cron] unable organizations:', e); return { withdrawn: 0 } })

  // 3. 申し出のない相談をコーディネーターの一覧に回す
  const escalated = await escalateUnmatchedCases().catch((e: unknown) => { console.error('[cron] escalate:', e); return 0 })

  // 3.5. 退会で消し残したものを消し直す
  const erased = await retryWithdrawalLeftovers().catch((e: unknown) => { console.error('[cron] withdrawal leftovers:', e); return { accounts: 0, files: 0 } })

  // 3.6. 手伝いの募集の、取り消しの知らせ
  const recruitNotices = await sendRecruitmentNotices().catch((e: unknown) => { console.error('[cron] recruitment notices:', e); return 0 })

  // 3.65. 手伝いの募集の、確定が残っている知らせ
  const settleReminders = await sendSettleReminders().catch((e: unknown) => { console.error('[cron] settle reminders:', e); return 0 })

  // 3.7. 手伝いの募集の、90 日の片付け
  const erasedRecruitments = await eraseFinishedRecruitments().catch((e: unknown) => { console.error('[cron] recruitment cleanup:', e); return 0 })

  // 4. 分類が抜けた相談を拾い直す(届けたときに AI が使えなかった・時間切れ・打ち切り・壊れた応答だったもの。断られたものは記録があるので拾わない)。
  //    届いて 10 分より前・7 日以内の受付中の相談を、1 回に 10 件まで
  let classified = 0
  const { data: unclassified, error: uErr } = await supabaseAdmin
    .from('cases')
    .select('id, owner_user_id')
    .is('ai_sdg_suggestion', null)
    .eq('status', 'OPEN')
    .lt('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
    .gt('created_at', new Date(Date.now() - 7 * 24 * 3_600_000).toISOString())
    .order('created_at', { ascending: true })
    .limit(AI_FETCH_MAX)
  if (uErr) console.error('[cron] unclassified:', uErr)
  const toClassify = (await withCurrentConsent(unclassified ?? [])).slice(0, AI_BATCH_MAX)
  const classifiedFlags = await mapInBatches(toClassify, CLASSIFY_CONCURRENCY, async (c) => {
    try {
      return await reclassifyCase(c.id as string)
    } catch (e) {
      console.error('[cron] classify:', e)
      return false
    }
  })
  classified = classifiedFlags.filter(Boolean).length
  // 機微になると個人の支え手の申し出が選べなくなり、申し出のない相談になることがある
  await escalateSoon(toClassify.filter((_, i) => classifiedFlags[i]).map((c) => c.id as string))

  // 5. 提案(#138)が抜けた相談を作る(届けた直後・書き足した直後の処理が落ちた・AI が時間切れだったもの)。分類が済んだ(断られて断りの記録があるものを含む)7 日以内の受付中の相談を、1 回に 10 件まで
  let suggested = 0
  const { data: unsuggested, error: sErr } = await supabaseAdmin
    .from('cases')
    .select('id, owner_user_id')
    .is('suggestions_generated_at', null)
    .not('ai_sdg_suggestion', 'is', null)
    .eq('status', 'OPEN')
    .lt('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
    .gt('created_at', new Date(Date.now() - 7 * 24 * 3_600_000).toISOString())
    .order('created_at', { ascending: true })
    .limit(AI_FETCH_MAX)
  if (sErr) console.error('[cron] unsuggested:', sErr)
  const suggestedFlags = await mapInBatches((await withCurrentConsent(unsuggested ?? [])).slice(0, AI_BATCH_MAX), CLASSIFY_CONCURRENCY, async (c) => {
    try {
      return await generateSuggestions(c.id as string)
    } catch (e) {
      console.error('[cron] suggest:', e)
      return false
    }
  })
  suggested = suggestedFlags.filter(Boolean).length

  await pruneRateLimitHits()

  // 7. 抜けた解決の要約を作る
  const summarized = await summarizeMissedCases(new Date()).catch((e: unknown) => { console.error('[cron] summaries:', e); return 0 })

  console.log(`[cron] resolved=${resolved} closed=${closed} withdrawn=${withdrawn} escalated=${escalated} erasedAccounts=${erased.accounts} erasedFiles=${erased.files} recruitNotices=${recruitNotices} settleReminders=${settleReminders} erasedRecruitments=${erasedRecruitments} classified=${classified} suggested=${suggested} summarized=${summarized}`)
  return NextResponse.json({ resolved, closed, withdrawn, escalated, erased, recruitNotices, settleReminders, erasedRecruitments, classified, suggested, summarized })
}
