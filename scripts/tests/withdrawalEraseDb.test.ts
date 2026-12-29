// 退会で「相談の内容も消す」を選んだ相談に、困りごとの分類だけが、あとで数えられる形で残るか(#224)。実行: npm run test:units
// いちばん新しい移行の関数を使い捨ての Postgres で動かし、相談と、相談に付く表のうち文の入るもの(TABLES)の残りを読んで、本人と支え手が書いた言葉がないことを見る。
// 見ていないもの: 解決した相談の要約(case_summaries。だれの相談か分からない形で残すと約束していて、作るときに caseKnowledge.ts が守る)と、文を持たない表。
// 列と表の決め忘れは withdrawalErase.test.ts が見る
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseAreaGoals } from '../../src/lib/domain/supportAreas'
import { disposablePostgres } from './postgres'

const db = disposablePostgres('withdrawalEraseDb', 55441)
const { skip, ok } = db
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ERASED = id(21), KEPT = id(22), ME = id(1)
const TABLES = ['cases', 'case_indicators', 'case_addenda', 'case_translations', 'case_suggestions', 'ratings', 'messages', 'offers', 'coordinator_nudges', 'case_referrals', 'case_handover_codes', 'case_internal_notes', 'case_company_needs', 'case_shown_suggestions']

const DIR = join(process.cwd(), 'migrations')
const v2 = readdirSync(DIR).filter((f) => f.startsWith('v2_')).sort().map((f) => readFileSync(join(DIR, f), 'utf8'))
const latest = (name: string) => v2.flatMap((sql) => sql.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\([\\s\\S]*?\\$\\$;`, 'g')) ?? []).at(-1)!

before(() => {
  if (skip) return
  db.start()
  ok(`
    CREATE TABLE cases (id uuid PRIMARY KEY, subject_type text DEFAULT 'PERSON', status text DEFAULT 'OPEN', title text, description_free text, ai_sdg_suggestion jsonb, sensitive_reasons text[], region_country text, region_area text, region_code text, municipality_code text,
      cancel_reason text, cancel_reason_note text, entry_code text, intake_qna jsonb, consultee_withdrawn_at timestamptz, updated_at timestamptz);
    CREATE TABLE case_indicators (case_id uuid, indicator_code text, source text, confidence real, reason text, status text);
    CREATE TABLE case_addenda (case_id uuid, body text); CREATE TABLE case_translations (case_id uuid, body text); CREATE TABLE case_suggestions (case_id uuid, reason text);
    CREATE TABLE ratings (case_id uuid, score int, comment text); CREATE TABLE messages (case_id uuid, content text);
    CREATE TABLE offers (case_id uuid, message text, withdrawal_reason text, status text, declined_at timestamptz, declined_by_user_id uuid, updated_at timestamptz);
    CREATE TABLE coordinator_nudges (case_id uuid, message text); CREATE TABLE case_referrals (case_id uuid, note text, status text);
    CREATE TABLE case_handover_codes (case_id uuid, code text); CREATE TABLE case_internal_notes (case_id uuid, body text); CREATE TABLE pending_file_deletions (bucket text, path text); CREATE TABLE case_company_needs (case_id uuid, service_key text); CREATE TABLE case_shown_suggestions (case_id uuid, item_kind text);
    ${latest('erase_case_contents')} ${latest('withdraw_consultations')}
  `)
})
after(() => { if (!skip) db.stop() })

test('「相談の内容も消す」を選んでも分類は残り、書いた言葉・理由・地域は残らない', { skip }, () => {
  const intake = JSON.stringify({
    version: 3, locale: 'ja', indicators: ['1.2.1', '3.4.2'], indicator_source: 'AI', indicator_texts: ['ひみつの選択肢'], since: 'ひみつの時期', wish: 'ひみつの望み',
    qa: [{ q: 'ひみつの質問', a: 'ひみつの答え' }], qa_ids: ['ひみつ'], disaster: { answers: 'ひみつの答え', location: 'ひみつの校区' }, proxy_display_name: 'ひみつの呼び名',
  })
  for (const caseId of [ERASED, KEPT]) {
    ok(`
      INSERT INTO cases (id, title, description_free, ai_sdg_suggestion, sensitive_reasons, region_country, region_area, region_code, municipality_code, cancel_reason, cancel_reason_note, entry_code, intake_qna)
        VALUES ('${caseId}', 'ひみつの題', 'ひみつの本文', '{"reason":"ひみつの見立て"}', '{ひみつの理由}', 'ひみつ', 'ひみつ', 'ひみつ', 'ひみつ', 'ひみつ', 'ひみつの理由', 'ひみつの店', '${intake}');
      INSERT INTO case_indicators VALUES ('${caseId}', '1.2.1', 'AI', 0.9, 'ひみつの理由', 'CONFIRMED'), ('${caseId}', '3.4.2', 'AI', 0.6, 'ひみつの理由', 'PROPOSED');
      INSERT INTO case_addenda VALUES ('${caseId}', 'ひみつの書き足し'); INSERT INTO case_translations VALUES ('${caseId}', 'ひみつの訳'); INSERT INTO case_suggestions VALUES ('${caseId}', 'ひみつの理由');
      INSERT INTO ratings VALUES ('${caseId}', 5, 'ひみつの評価'); INSERT INTO messages VALUES ('${caseId}', 'ひみつのやりとり'); INSERT INTO offers VALUES ('${caseId}', 'ひみつの申し出', 'ひみつの理由', 'ACCEPTED');
      INSERT INTO coordinator_nudges VALUES ('${caseId}', 'ひみつの声かけ'); INSERT INTO case_referrals VALUES ('${caseId}', 'ひみつのメモ', 'CONTACTED');
      INSERT INTO case_handover_codes VALUES ('${caseId}', 'ひみつ'); INSERT INTO case_internal_notes VALUES ('${caseId}', 'ひみつのメモ'); INSERT INTO case_company_needs VALUES ('${caseId}', 'ひみつの種類'); INSERT INTO case_shown_suggestions VALUES ('${caseId}', 'ひみつの会社')`)
    ok(`SELECT withdraw_consultations(ARRAY['${caseId}']::uuid[], '${ME}', ${caseId === ERASED})`)
  }
  const left = (caseId: string) => TABLES.map((t) => ok(`SELECT coalesce(json_agg(t), '[]') FROM ${t} t WHERE ${t === 'cases' ? 'id' : 'case_id'} = '${caseId}'`)).join('\n')
  assert.doesNotMatch(left(ERASED), /ひみつ/)
  assert.match(left(KEPT), /ひみつの本文/)

  // 相談の種類と、大分類(ゴール)・中分類(ターゲット)の番号で、消していない相談と同じに数えられる
  const counted = (caseId: string) => ok(`SELECT string_agg(c.subject_type || ' ' || i.indicator_code || ' ' || i.source || ' ' || i.status, ',' ORDER BY i.indicator_code) FROM cases c JOIN case_indicators i ON i.case_id = c.id WHERE c.id = '${caseId}'`)
  assert.equal(counted(ERASED), 'PERSON 1.2.1 AI CONFIRMED,PERSON 3.4.2 AI PROPOSED')
  assert.equal(counted(ERASED), counted(KEPT))
  assert.deepEqual(JSON.parse(ok(`SELECT intake_qna FROM cases WHERE id = '${ERASED}'`)), { version: 3, indicators: ['1.2.1', '3.4.2'], indicator_source: 'AI' })
  assert.deepEqual(caseAreaGoals('PERSON', ['1.2.1', '3.4.2']), [1, 3])
})
