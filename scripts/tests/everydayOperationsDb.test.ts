// 移行(migrations/)をすべて流した DB で、アプリと同じ service_role として、いつもの操作を動かす。実行: npm run test:units
// 一部の移行だけの DB や、持ち主(root)で動かすテストでは、あとの移行が権限を外したことに気づけない(#275 で見逃した)。
// v2_45〜v2_53 の戻し方を流したあとでも、同じ操作がすべて通ることも見る
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { recruitmentDb, id, today, COORDINATOR, JOB, ORG, OTHER_ORG, P } from './recruitmentFixture'
import { undoCompanyListings, undoContractEnd, undoContributionsSeen, undoLeadNotices, undoOutcomes, undoRecords, undoReferralNotice, undoSteps } from './recruitmentUndo'

const db = recruitmentDb('everydayOperationsDb', 55452)
const { skip, ok } = db
before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })

// 支援中の相談(花子が中心・団体が 2 人目)と、受付中の相談(次郎と団体が申し出中)
const MATCHED = id(51), OPEN = id(52)
const CHOSEN = id(61), CHOSEN_ORG = id(62), WAITING = id(63), WAITING_ORG = id(64)
const offer = (o: string, c: string, user: string, org: string | null, order: number | null) => `('${o}', '${c}', '${org ? 'ORGANIZATION' : 'INDIVIDUAL'}', '${user}', ${org ? `'${org}'` : 'NULL'}, '${user}', '手伝います', ${order ? `'ACCEPTED', ${order}, now()` : "'PENDING', NULL, NULL"})`
function reset() {
  db.people()
  ok(`
    INSERT INTO cases (id, title, description_free, owner_user_id, status, display_id, subject_type, subject_organization_id, is_sensitive) VALUES
      ('${MATCHED}', '題', '本文', '${P.相談者}', 'MATCHED', 'C-1', 'COMPANY', '${OTHER_ORG}', false), ('${OPEN}', '題', '本文', '${P.相談者}', 'OPEN', 'C-2', 'COMPANY', '${OTHER_ORG}', false);
    INSERT INTO offers (id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES
      ${[offer(CHOSEN, MATCHED, P.花子, null, 1), offer(CHOSEN_ORG, MATCHED, P.管理者, ORG, 2), offer(WAITING, OPEN, P.次郎, null, null), offer(WAITING_ORG, OPEN, P.メンバー, ORG, null)].join(', ')};
    INSERT INTO case_indicators (case_id, indicator_code, status, source) VALUES ('${MATCHED}', 'COMPANY:4', 'CONFIRMED', 'ADMIN');
    INSERT INTO record_publications (user_id, token) VALUES ('${P.花子}', 'abcdefghijklmnopqrstuv')`)
}

const status = (o: string) => ok(`SELECT concat_ws(' ', status, accepted_order) FROM offers WHERE id = '${o}'`)
const caseState = (c: string) => ok(`SELECT status FROM cases WHERE id = '${c}'`)
// 名前: [service_role で流す SQL, 流したあとの状態, 期待する状態]
const OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  // 番号(display_id)は trigger が連番から付ける。列は src/app/api/cases/route.ts と同じ
  相談を届ける: [`INSERT INTO cases (owner_user_id, assignee_user_id, subject_type, subject_organization_id, title, description_free, urgency, status, visibility, intake_qna, region_country, region_code, municipality_code, locale, is_minor, is_sensitive, sensitive_reasons, affected_population, entry_channel, entry_code, ai_sdg_suggestion, submission_key)
    VALUES ('${P.三郎}', '${P.三郎}', 'COMPANY', '${OTHER_ORG}', '届いた相談', '本文', 'Low', 'OPEN', 'LISTED', '{"version":4}', 'JP', NULL, NULL, 'ja', false, false, '{}', 1, 'DIRECT', NULL, NULL, 'key-1') RETURNING id`,
    () => ok(`SELECT (display_id ~ '^CASE-[0-9]{5}$') || ' ' || status FROM cases WHERE owner_user_id = '${P.三郎}'`), 'true OPEN'],
  相談者が支え手を選ぶ: [`SELECT accept_sos_offer('${WAITING}', '${P.相談者}', 3)`, () => [status(WAITING), caseState(OPEN)], ['ACCEPTED 1', 'MATCHED']],
  相談者が団体を選ぶ: [`SELECT accept_sos_offer('${WAITING_ORG}', '${P.相談者}', 3)`, () => [status(WAITING_ORG), caseState(OPEN)], ['ACCEPTED 1', 'MATCHED']],
  相談者が見送る: [`SELECT decline_offer('${WAITING}', '${P.相談者}')`, () => status(WAITING), 'DECLINED'],
  申し出を取り下げる: [`SELECT withdraw_offer('${WAITING}', '${P.次郎}', NULL)`, () => status(WAITING), 'WITHDRAWN'],
  '中心の支え手がやめる(次の人に移る)': [`SELECT withdraw_offer('${CHOSEN}', '${P.花子}', '都合により')`, () => [status(CHOSEN).split(' ')[0], status(CHOSEN_ORG), caseState(MATCHED)], ['WITHDRAWN', 'ACCEPTED 1', 'MATCHED']],
  団体の待っている申し出をまとめて取り下げる: [`SELECT withdraw_waiting_offers(ARRAY['${ORG}'::uuid])`, () => status(WAITING_ORG), 'WITHDRAWN'],
  解決する: [`UPDATE cases SET status = 'RESOLVED', resolved_at = now() WHERE id = '${MATCHED}'; SELECT record_case_resolution('${MATCHED}')`, () => ok(`SELECT count(*) FROM contributions WHERE case_id = '${MATCHED}'`), '2'],
  // 列は src/app/api/cases/[id]/addenda/route.ts と同じ(種類を書かない。前の版のアプリも同じ)
  相談者が追記する: [`INSERT INTO case_addenda (case_id, seq, body, created_by_user_id, submission_key) SELECT '${OPEN}', n, '追記', '${P.相談者}', 'key-' || n FROM generate_series(1, 3) n`, () => ok(`SELECT string_agg(seq || body, ',' ORDER BY seq) FROM case_addenda WHERE case_id = '${OPEN}'`), '1追記,2追記,3追記'],
  支え手の退会: [`SELECT withdraw_person('${P.花子}', '{}', false, false)`, () => [status(CHOSEN).split(' ')[0], status(CHOSEN_ORG), ok(`SELECT withdrawn_at IS NOT NULL FROM users WHERE id = '${P.花子}'`)], ['WITHDRAWN', 'ACCEPTED 1', 't']],
  相談者の退会: [`SELECT withdraw_person('${P.相談者}', '{}', true, false)`, () => ok(`SELECT withdrawn_at IS NOT NULL FROM users WHERE id = '${P.相談者}'`), 't'],
  '最後の 1 人の退会(団体が閉じる)': [`SELECT withdraw_person('${P.他団体の管理者}')`, () => ok(`SELECT status FROM organizations WHERE id = '${OTHER_ORG}'`), 'ARCHIVED'],
  利用停止: [`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, () => [status(CHOSEN_ORG), ok('SELECT count(*) FROM record_publications')], ['ACCEPTED 1', '0']],
  '18歳未満への変更': [`UPDATE users SET age_years = 17, age_base_date = ${today} WHERE id = '${P.花子}'`, () => status(CHOSEN_ORG), 'ACCEPTED 1'],
  // 列は src/app/api/me/push/route.ts と同じ
  スマホへの通知の登録と解除: [`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES ('${P.花子}', 'https://fcm.googleapis.com/1', 'p', 'a', now()) ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id; INSERT INTO notification_prefs (user_id, push_enabled) VALUES ('${P.花子}', true) ON CONFLICT (user_id) DO UPDATE SET push_enabled = true; DELETE FROM push_subscriptions WHERE user_id = '${P.花子}'`,
    () => [ok('SELECT count(*) FROM push_subscriptions'), ok(`SELECT push_enabled FROM notification_prefs WHERE user_id = '${P.花子}'`)], ['0', 't']],
  支え手の登録の停止: [`UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`, () => status(CHOSEN_ORG), 'ACCEPTED 1'],
  支え手の登録を消す: [`DELETE FROM supporter_profiles WHERE user_id = '${P.花子}'`, () => status(CHOSEN_ORG), 'ACCEPTED 1'],
  団体の停止と解除: [`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'; UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${ORG}'`, () => status(CHOSEN), 'ACCEPTED 1'],
  メンバーを外す: [`UPDATE organization_memberships SET status = 'LEFT', left_at = now() WHERE organization_id = '${ORG}' AND user_id = '${P.メンバー}'`, () => ok(`SELECT supporter_user_id FROM offers WHERE id = '${WAITING_ORG}'`), P.管理者],
}
// 手伝いの募集(#242)。花子は募集に応募して参加が決まり、当日を迎えている。表がある(v2_45・v2_46 を流した)DB でだけ動かす
const APP = id(71)
// 3 日前に終わって、確定が残っている募集
const PAST_JOB = id(72)
function resetRecruitment() {
  reset()
  db.job(JOB, { held_on: today, apply_by: today })
  db.job(PAST_JOB, { held_on: `${today} - 3`, apply_by: `${today} - 3` })
  ok(`INSERT INTO recruitment_applications (id, recruitment_id, user_id, status, shared_name, decided_at) VALUES ('${APP}', '${JOB}', '${P.花子}', 'CONFIRMED', '本名', now()), ('${id(73)}', '${PAST_JOB}', '${P.花子}', 'CONFIRMED', '本名', now())`)
}
const settle = `SELECT settle_attendance('${APP}', '${ORG}', '${P.メンバー}', true)`
const HELP_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  応募する: [`SELECT apply_to_recruitment('${JOB}', '${P.次郎}', true, true, true, NULL)`, () => ok(`SELECT status FROM recruitment_applications WHERE user_id = '${P.次郎}'`), 'APPLIED'],
  参加を取り消す: [`SELECT leave_recruitment('${APP}', '${P.花子}', 'CONFIRMED')`, () => db.state(APP), 'CANCELLED PERSON'],
  やりとりを送る: [`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${APP}', '${P.花子}', 'PERSON', '文'); SELECT recruitment_last_messages('${P.花子}', NULL)`, () => ok('SELECT count(*) FROM recruitment_messages'), '1'],
  来てくれたと確定する: [settle, () => [db.state(APP), db.helped(APP)], ['ATTENDED', `HELPED ${P.花子}`]],
  来なかったと確定する: [settle.replace('true', 'false'), () => [db.state(APP), db.helped(APP)], ['ABSENT', '']],
  来なかったの誤りを直す: [`${settle.replace('true', 'false')}; SELECT correct_absence('${APP}', '${P.運営}', '団体の押し間違い')`, () => [db.state(APP), db.helped(APP)], ['ATTENDED', `HELPED ${P.花子}`]],
  確定が残っている募集を取り出す: ['SELECT take_settle_reminders()', () => ok(`SELECT string_agg(id::text, ',') FROM recruitments WHERE settle_reminded_at IS NOT NULL`), PAST_JOB],
  手伝いの記録を取り消す: [`${settle}; SELECT revoke_help_record('${APP}', '${P.運営}', '虚偽のため')`, () => [db.state(APP), db.helped(APP)], ['ATTENDED', `HELPED ${P.花子},CORRECTION ${P.花子}`]],
  '90 日の片付け': ['SELECT erase_finished_recruitments()', () => db.copy(APP), '本名'],
  '手伝いの記録のある人の退会(記録を残す)': [`${settle}; SELECT withdraw_person('${P.花子}', '{}', false, false)`, () => [db.copy(APP), db.helped(APP)], ['', `HELPED ${P.花子}`]],
  '手伝いの記録のある人の退会(記録も消す)': [`${settle}; SELECT withdraw_person('${P.花子}')`, () => [db.state(APP), db.helped(APP)], ['ATTENDED', '']],
  募集を出した団体の停止: [`${settle}; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, () => [db.jobState(JOB), db.helped(APP)], ['CANCELLED SYSTEM', `HELPED ${P.花子}`]],
}
// 主担当を引き継いだ人の印(v2_47)。印の列がある DB でだけ動かす。[印を付けた申し出, 知らせた申し出]
const marked = () => ok(`SELECT concat_ws('|', count(lead_handed_at) FILTER (WHERE id = '${CHOSEN_ORG}'), count(lead_notified_at) FILTER (WHERE id = '${CHOSEN_ORG}'), count(lead_handed_at) FILTER (WHERE id <> '${CHOSEN_ORG}')) FROM offers`)
const LEAD_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  '主担当が移り、知らせを取り出す': [`SELECT withdraw_offer('${CHOSEN}', '${P.花子}', '都合により'); SELECT take_lead_notices()`, () => [status(CHOSEN_ORG), marked()], ['ACCEPTED 1', '1|1|0']],
  '主担当が退会して移り、知らせを取り出す': [`SELECT withdraw_person('${P.花子}', '{}', false, false); SELECT take_lead_notices()`, () => [status(CHOSEN_ORG), marked()], ['ACCEPTED 1', '1|1|0']],
  '主担当の利用停止で移る(まだ知らせていない)': [`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, () => [status(CHOSEN_ORG), marked()], ['ACCEPTED 1', '1|0|0']],
  相談者に選ばれて主担当になった人には印を付けない: [`SELECT accept_sos_offer('${WAITING}', '${P.相談者}', 3); SELECT take_lead_notices()`, () => [status(WAITING), marked()], ['ACCEPTED 1', '0|0|0']],
}
// 解決のときか解決のあとに、対策とその後の経過を書く(v2_49)。種類の列がある DB でだけ動かす。列は src/app/api/cases/[id]/actions/route.ts と src/lib/server/caseKnowledge.ts と同じ
const outcome = (seq = 4, kind = 'OUTCOME') => `INSERT INTO case_addenda (case_id, kind, seq, body, created_by_user_id, submission_key) VALUES ('${MATCHED}', '${kind}', ${seq}, '経過', '${P.相談者}', NULL)`
const summary = (source: string, reviewed: string) => `INSERT INTO case_summaries (case_id, content, actions, aftermath, source, reviewed_at, includes_outcome) VALUES ('${MATCHED}', '前の要約', '', '', '${source}', ${reviewed}, false)`
const redo = `UPDATE case_summaries SET content = '新しい要約', includes_outcome = true WHERE case_id = '${MATCHED}' AND source = 'AI' AND reviewed_at IS NULL AND includes_outcome = false`
const written = () => ok(`SELECT string_agg(kind || seq || body, ',' ORDER BY seq) FROM case_addenda WHERE case_id = '${MATCHED}'`)
const RESOLVE = OPERATIONS.解決する[0]
// 会社の相談は、出した人が退会しても会社に残る。退会は、個人の相談で見る
const RESOLVE_PERSONAL = `UPDATE cases SET subject_type = 'PERSON', subject_organization_id = NULL WHERE id = '${MATCHED}'; ${RESOLVE}`
const OUTCOME_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  解決して経過を書く: [`${RESOLVE}; ${outcome()}`, () => [caseState(MATCHED), written()], ['RESOLVED', 'OUTCOME4経過']],
  '追記を 3 回した相談にも経過を書ける': [`INSERT INTO case_addenda (case_id, seq, body) SELECT '${MATCHED}', n, '追記' FROM generate_series(1, 3) n; ${RESOLVE}; ${outcome()}`, written, 'ADDENDUM1追記,ADDENDUM2追記,ADDENDUM3追記,OUTCOME4経過'],
  経過を使って要約を作り直す: [`${RESOLVE}; ${summary('AI', 'NULL')}; ${outcome()}; ${redo}`, () => ok('SELECT content FROM case_summaries'), '新しい要約'],
  運営が見直した要約は作り直さない: [`${RESOLVE}; ${summary('AI', 'now()')}; ${outcome()}; ${redo}`, () => ok('SELECT content FROM case_summaries'), '前の要約'],
  '経過を書いた人の退会(相談の内容は残す)': [`${RESOLVE_PERSONAL}; ${outcome()}; SELECT withdraw_person('${P.相談者}', '{}', false, false)`, () => ok('SELECT count(*) FROM case_addenda'), '1'],
  '経過を書いた人の退会(相談の内容も消す)': [`${RESOLVE_PERSONAL}; ${outcome()}; SELECT withdraw_person('${P.相談者}', '{}', true, false)`, () => ok('SELECT count(*) FROM case_addenda'), '0'],
  // 別の文が送られたことを知らせる印。続けて付けても 1 回だけ(src/app/api/cases/[id]/actions/route.ts の firstOtherText)
  '別の経過を知らせるのは 1 回だけ': [`${RESOLVE}; ${outcome()}; UPDATE case_addenda SET other_text_told_at = '2026-01-01' WHERE kind = 'OUTCOME' AND other_text_told_at IS NULL; UPDATE case_addenda SET other_text_told_at = '2026-02-02' WHERE kind = 'OUTCOME' AND other_text_told_at IS NULL`, () => ok('SELECT other_text_told_at::date FROM case_addenda'), '2026-01-01'],
  '退会した相談には、あとから経過が入らない': [`${RESOLVE_PERSONAL}; SELECT withdraw_person('${P.相談者}', '{}', false, false); ${outcome()}`, () => ok('SELECT count(*) FROM case_addenda'), '0'],
}
// 契約の終わりと申し込み・引き継ぎコードの再発行(v2_51)。終える処理がある DB でだけ動かす
const contractOf = "(SELECT id FROM coordinator_contracts)"
const CONTRACT_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  契約を都合で終える: [`SELECT end_coordinator_contract(${contractOf}, 'CONVENIENCE', NULL)`, () => ok(`SELECT c.status || ' ' || c.end_reason || ' ' || g.vetting_status FROM coordinator_contracts c JOIN organizations g ON g.id = c.organization_id`), 'ENDED CONVENIENCE NOT_APPLIED'],
  '違反で解除する(利用の停止も)': [`SELECT end_coordinator_contract(${contractOf}, 'VIOLATION', NULL)`, () => ok(`SELECT c.status || ' ' || c.end_reason || ' ' || g.vetting_status FROM coordinator_contracts c JOIN organizations g ON g.id = c.organization_id`), 'ENDED VIOLATION SUSPENDED'],
  約款に同意して本契約を申し込む: [`INSERT INTO coordinator_contracts (organization_id, plan, contact_department, contact_name, contact_email, requested_by_user_id, terms_version, terms_url, terms_agreed_at) VALUES ('${COORDINATOR}', 'ANNUAL', '福祉課', '見本', 'a@example.com', '${P.契約だけの団体の人}', '1', 'https://example.com/', now())`, () => ok("SELECT count(*) FROM coordinator_contracts WHERE status = 'REQUESTED'"), '1'],
  契約の終わりを知らせた印: [`UPDATE coordinator_contracts SET end_notice_sent_at = now() WHERE end_notice_sent_at IS NULL`, () => ok('SELECT count(end_notice_sent_at) FROM coordinator_contracts'), '1'],
  引き継ぎコードを再発行する: [`INSERT INTO case_handover_codes (case_id, code_hash, expires_at, created_by_user_id) VALUES ('${OPEN}', 'a', now(), '${P.管理者}'); UPDATE case_handover_codes SET code_hash = 'b', failed_attempts = 0 WHERE case_id = '${OPEN}' AND used_at IS NULL`, () => ok('SELECT code_hash FROM case_handover_codes'), 'b'],
}
// 会社を提案に入れる(v2_52)。表がある DB でだけ動かす。流す SQL は src/lib/server/companyListings.ts・scripts/companyImport.ts と同じ
const COMPANY = id(81)
const need = (service: string, caseId = OPEN) => `INSERT INTO case_company_needs (case_id, service_key, chosen_at) VALUES ('${caseId}', '${service}', now()) ON CONFLICT (case_id) DO UPDATE SET service_key = EXCLUDED.service_key, chosen_at = EXCLUDED.chosen_at`
const needs = () => ok("SELECT string_agg(service_key, ',') FROM case_company_needs")
const company = `INSERT INTO company_listings (id, service_key, area_code, corporate_number, name, address, website_url, source_checked_at, registry_date) VALUES ('${COMPANY}', 'MOVING', 'JP-13', '0000000000001', '見本運送', '東京都', 'https://example.com/', now(), '2026-12-28')`
const again = `INSERT INTO company_listings (service_key, area_code, corporate_number, name, address, website_url, source_checked_at, registry_date, unlisted_at) VALUES ('MOVING', 'JP-13', '0000000000001', '見本運送 2', '東京都', 'https://example.com/', now(), '2026-12-28', NULL) ON CONFLICT (service_key, area_code, corporate_number) DO UPDATE SET name = EXCLUDED.name, unlisted_at = EXCLUDED.unlisted_at`
const hide = `UPDATE company_listings SET hidden_at = now(), hidden_reason = '報告' WHERE corporate_number = '0000000000001' AND hidden_at IS NULL`
const PERSONAL = `UPDATE cases SET subject_type = 'PERSON', subject_organization_id = NULL WHERE id = '${OPEN}'`
const SHOW = `INSERT INTO case_shown_suggestions (case_id, item_kind, item_id) VALUES ('${OPEN}', 'ORGANIZATION', '${id(82)}'), ('${OPEN}', 'COMPANY', '${COMPANY}') ON CONFLICT (case_id, item_kind, item_id) DO NOTHING`
const seen = () => ok('SELECT count(*) FROM case_shown_suggestions')
const COMPANY_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  '必要なサービスの種類を残し、選び直す': [`${need('MOVING')}; ${need('PRINTING')}`, needs, 'PRINTING'],
  '画面に出した団体と会社を残す。2 回開いても 1 件ずつ': [`${SHOW}; ${SHOW}`, seen, '2'],
  '画面に出した記録は、相談の内容も消す退会で消える': [`${PERSONAL}; ${SHOW}; SELECT withdraw_person('${P.相談者}', '{}', true, false)`, seen, '0'],
  種類が要らなくなったら消す: [`${need('MOVING')}; DELETE FROM case_company_needs WHERE case_id = '${OPEN}'`, needs, ''],
  '会社を取り込み、一覧から外し、また載せる': [`${company}; UPDATE company_listings SET unlisted_at = now() WHERE id = '${COMPANY}'; ${again}`, () => ok("SELECT string_agg(id || name || (unlisted_at IS NULL), ',') FROM company_listings"), `${COMPANY}見本運送 2true`],
  '掲載をやめた会社は、取り込み直しても戻らない': [`${company}; ${hide}; ${again}`, () => ok('SELECT count(hidden_at) FROM company_listings'), '1'],
  '種類を選んだ相談の人の退会(相談の内容は残す)': [`${PERSONAL}; ${need('MOVING')}; SELECT withdraw_person('${P.相談者}', '{}', false, false)`, needs, 'MOVING'],
  '種類を選んだ相談の人の退会(相談の内容も消す)': [`${PERSONAL}; ${need('MOVING')}; SELECT withdraw_person('${P.相談者}', '{}', true, false)`, needs, ''],
  '退会した相談には、あとから種類が入らない': [`${PERSONAL}; SELECT withdraw_person('${P.相談者}', '{}', false, false); ${need('MOVING')}`, needs, ''],
}
// 社会貢献の記録で、届いたことを見せた印を進める(v2_53)。列がある DB でだけ動かす。流す SQL は src/lib/server/contributions.ts の markContributionsSeen と同じ
const seeUntil = (at: string) => `UPDATE users SET contributions_seen_at = '${at}' WHERE id = '${P.花子}' AND contributions_seen_at < '${at}'`
const seenUntil = () => ok(`SELECT coalesce(to_char(contributions_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), 'なし') FROM users WHERE id = '${P.花子}'`)
const SEEN_OPERATIONS: Record<string, [string, () => unknown, unknown]> = {
  '印は進むだけで、戻らない': [`${seeUntil('2099-01-02T00:00:00Z')}; ${seeUntil('2099-01-01T00:00:00Z')}`, seenUntil, '2099-01-02'],
  '登録した人には、登録した時刻が入る': [`INSERT INTO users (id, auth_user_id, role, display_name) VALUES ('${id(90)}', '${id(90)}', 'PERSON', 'よびな')`, () => ok(`SELECT contributions_seen_at > now() - interval '1 minute' FROM users WHERE id = '${id(90)}'`), 't'],
  '退会すると印も消え、あとから入らない(記録は残す)': [`SELECT withdraw_person('${P.花子}', '{}', false, false); UPDATE users SET contributions_seen_at = now() WHERE id = '${P.花子}'`, seenUntil, 'なし'],
  '退会すると印も消える(記録も消す)': [`SELECT withdraw_person('${P.花子}')`, seenUntil, 'なし'],
}
function runAll(when: string) {
  for (const [name, [operation, state, expected]] of Object.entries(OPERATIONS)) {
    reset()
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
  if (ok("SELECT to_regprocedure('take_lead_notices(integer)') IS NOT NULL") === 't') for (const [name, [operation, state, expected]] of Object.entries(LEAD_OPERATIONS)) {
    reset()
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
  if (ok("SELECT to_regprocedure('end_coordinator_contract(uuid, text, uuid)') IS NOT NULL") === 't') for (const [name, [operation, state, expected]] of Object.entries(CONTRACT_OPERATIONS)) {
    reset()
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
  if (ok("SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'contributions_seen_at'") === '1') for (const [name, [operation, state, expected]] of Object.entries(SEEN_OPERATIONS)) {
    reset()
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
  if (ok("SELECT to_regclass('public.company_listings') IS NOT NULL") === 't') for (const [name, [operation, state, expected]] of Object.entries(COMPANY_OPERATIONS)) {
    reset()
    ok('TRUNCATE company_listings, case_company_needs, case_shown_suggestions')
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
  if (ok("SELECT count(*) FROM information_schema.columns WHERE table_name = 'case_addenda' AND column_name = 'kind'") === '1') {
    for (const [name, [operation, state, expected]] of Object.entries(OUTCOME_OPERATIONS)) {
      reset()
      const answer = db.sql(operation, 'service_role')
      assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
      assert.deepEqual(state(), expected, `${when}: ${name}`)
    }
    // 2 件目の経過・種類と回数が合わない行・4 回目の追記・知らない種類は断る
    for (const [first, second] of [[outcome(), outcome()], ['SELECT 1', outcome(1)], ['SELECT 1', outcome(5)], ['SELECT 1', outcome(4, 'ADDENDUM')], ['SELECT 1', outcome(0, 'ADDENDUM')], ['SELECT 1', outcome(4, 'OTHER')]]) {
      reset()
      ok(first, 'service_role')
      assert.match(db.sql(second, 'service_role'), /case_addenda_(kind_seq|case_id_seq_key)/, `${when}: ${second}`)
    }
  }
  if (ok("SELECT to_regclass('public.recruitments') IS NULL") === 't') return
  for (const [name, [operation, state, expected]] of Object.entries(HELP_OPERATIONS)) {
    resetRecruitment()
    // 退会で写しを消すのは v2_45 の trigger なので、外しているあいだは動かさない
    if (when.includes('trigger') && /退会|停止/.test(name)) continue
    const answer = db.sql(operation, 'service_role')
    assert.doesNotMatch(answer, /ERROR|"error"/, `${when}: ${name} ${answer.split("\n")[0]}`)
    assert.deepEqual(state(), expected, `${when}: ${name}`)
  }
}

test('すべての移行を流した DB で、いつもの操作が service_role で通る', { skip }, () => runAll('最新'))

test('アプリが呼ぶ DB の関数と、その中から呼ぶ関数を、service_role が実行できる', { skip }, () => {
  const root = join(process.cwd(), 'src')
  const called = [...new Set((readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...readFileSync(join(root, f), 'utf8').matchAll(/(?:\.rpc|callRecruitmentRpc(?:<[^(]*>)?)\(\s*'(\w+)'/g)].map((m) => m[1])))]
  assert.ok(called.length > 25)
  // 掲載台帳の検索は pgvector の列を使う移行(v2_18・v2_23)が作るので、この DB にはない
  const known = JSON.parse(ok(`SELECT json_object_agg(proname, json_build_object('may', may, 'definer', prosecdef, 'body', prosrc)) FROM (SELECT proname, bool_and(has_function_privilege('service_role', oid, 'EXECUTE')) AS may, bool_and(prosecdef) AS prosecdef, string_agg(prosrc, ' ') AS prosrc FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind = 'f' GROUP BY proname) f`)) as Record<string, { may: boolean; definer: boolean; body: string }>
  assert.deepEqual(called.filter((f) => !known[f]).sort(), ['match_directory_by_embedding', 'match_directory_by_indicators'])
  const queue = called.filter((f) => known[f])
  const seen = new Set(queue)
  // SECURITY DEFINER の関数の中は持ち主の権限で動くので、たどらない
  for (const f of queue) {
    assert.ok(known[f].may, `${f} を service_role が実行できない`)
    if (known[f].definer) continue
    for (const inner of Object.keys(known)) if (!seen.has(inner) && new RegExp(`\\b${inner}\\(`).test(known[f].body)) { seen.add(inner); queue.push(inner) }
  }
  assert.ok(seen.has('person_may_support') && seen.has('settle_case_leads'))
})

test('v2_47・v2_48 の戻し方を書いてあるとおりに流しても、選ぶ・取り下げ・退会などが通る。流し直しても、v2_41 から流し直しても同じ', { skip }, () => {
  resetRecruitment()
  ok(`SELECT withdraw_offer('${CHOSEN}', '${P.花子}', '都合により')`)
  ok(undoReferralNotice())
  ok(undoLeadNotices())
  assert.equal(ok("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('lead_handed_at', 'lead_notified_at', 'told_notified_at')"), '0')
  // 主担当は、移った先のまま
  assert.equal(status(CHOSEN_ORG), 'ACCEPTED 1')
  runAll('v2_47 を戻したあと')
  for (const from of [['v2_47_lead_notices.sql'], ['v2_41_lead_handover.sql', 'v2_47_lead_notices.sql']]) {
    for (const file of [...from, 'v2_48_referral_told_notice.sql', 'v2_50_notices_once.sql', 'v2_51_contract_end.sql']) db.migrate(file)
    runAll(`${from[0]} から流し直したあと`)
  }
})

test('会社の一覧と、選んだ種類は、service_role だけが読み書きできる。一覧の行は消せない', { skip }, () => {
  ok('TRUNCATE company_listings, case_company_needs, case_shown_suggestions')
  ok(company, 'service_role')
  for (const role of ['anon', 'authenticated']) for (const table of ['company_listings', 'case_company_needs', 'case_shown_suggestions']) assert.match(db.sql(`SELECT * FROM ${table}`, role), /permission denied/, `${role} ${table}`)
  assert.match(db.sql('DELETE FROM company_listings', 'service_role'), /permission denied/)
  for (const [change, constraint] of [["website_url = 'http://example.com/'", 'website'], ["website_url = 'javascript:alert(1)'", 'website'], ["website_url = 'https://bank.example@example.com/'", 'website'], ["area_code = 'JP-48'", 'area'], ["area_code = 'US'", 'area'], ["corporate_number = '123'", 'number'], ['hidden_at = now()', 'hidden'], ["service_key = 'moving'", 'service']]) {
    assert.match(db.sql(`UPDATE company_listings SET ${change}`, 'service_role'), new RegExp(`company_listings_${constraint}`), change)
  }
})

test('v2_53 の戻し方を書いてあるとおりに流しても、いつもの操作が通る。流し直せる', { skip }, () => {
  reset()
  ok(undoContributionsSeen())
  assert.equal(ok("SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'contributions_seen_at'"), '0')
  runAll('v2_53 を戻したあと')
  db.migrate('v2_53_contributions_seen.sql')
  runAll('v2_53 を流し直したあと')
})

test('v2_52 の戻し方を書いてあるとおりに流しても、いつもの操作が通る。流し直せる', { skip }, () => {
  reset()
  ok('TRUNCATE company_listings, case_company_needs, case_shown_suggestions')
  ok(`${company}; ${need('MOVING')}`, 'service_role')
  ok(undoCompanyListings())
  assert.equal(ok("SELECT to_regclass('public.company_listings') IS NULL AND to_regclass('public.case_company_needs') IS NULL"), 't')
  runAll('v2_52 を戻したあと')
  db.migrate('v2_52_company_listings.sql')
  runAll('v2_52 を流し直したあと')
})

test('v2_51 の戻し方を書いてあるとおりに流しても、いつもの操作が通る。違反で解除した契約があっても戻せ、流し直せる', { skip }, () => {
  reset()
  ok(CONTRACT_OPERATIONS['違反で解除する(利用の停止も)'][0], 'service_role')
  ok(undoContractEnd())
  assert.equal(ok("SELECT count(*) FROM information_schema.columns WHERE table_name = 'coordinator_contracts' AND column_name IN ('end_reason', 'terms_version', 'end_notice_sent_at')"), '0')
  assert.equal(ok("SELECT count(*) FROM pg_indexes WHERE indexname = 'idx_coordinator_contracts_one_trial'"), '0')
  runAll('v2_51 を戻したあと')
  db.migrate('v2_51_contract_end.sql')
  runAll('v2_51 を流し直したあと')
})

test('v2_49 の戻し方を書いてあるとおりに流すと、経過だけが消え、追記は 3 回までのまま残る。流し直しても、いつもの操作が通る', { skip }, () => {
  reset()
  ok(`${OPERATIONS.相談者が追記する[0]}; ${RESOLVE}; ${outcome()}`, 'service_role')
  ok(undoOutcomes())
  assert.equal(ok('SELECT count(*) || \' \' || max(seq) FROM case_addenda'), '3 3')
  assert.match(db.sql(`INSERT INTO case_addenda (case_id, seq, body) VALUES ('${MATCHED}', 4, 'x')`), /case_addenda_seq_check/)
  runAll('v2_49 を戻したあと')
  db.migrate('v2_49_case_outcomes.sql')
  // 前に作った移行(表を作った v2_22)を流し直しても、種類ごとの決まりは変わらない
  db.migrate('v2_22_case_addenda.sql')
  runAll('v2_49 を流し直したあと')
})

test('v2_45・v2_46 の戻し方を書いてあるとおりに流しても、いつもの操作が通る', { skip }, () => {
  const { triggers, all } = undoSteps()
  db.people()
  ok(triggers)
  runAll('trigger だけを外したあと')
  // 手伝いの記録が入っていても戻せる。ほかの記録は残る
  resetRecruitment()
  ok(settle)
  ok(`INSERT INTO contributions (user_id, case_id, kind) VALUES ('${P.花子}', '${MATCHED}', 'RESOLVED')`)
  ok(undoRecords())
  assert.equal(ok('SELECT string_agg(kind, \',\') FROM contributions'), 'RESOLVED')
  ok(all)
  assert.equal(ok("SELECT to_regclass('public.recruitments') IS NULL"), 't')
  runAll('すべて消したあと')
  db.migrate('v2_45_recruitments.sql')
  db.migrate('v2_46_recruitment_records.sql')
  runAll('流し直したあと')
  // v2_45 だけを流し直しても(docs/operations.md §5.9)、v2_46 の動きは変わらない
  db.migrate('v2_45_recruitments.sql')
  runAll('v2_45 だけを流し直したあと')
})
