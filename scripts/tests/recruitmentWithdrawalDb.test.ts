// 退会・利用停止・年齢の変更・支え手の登録の取りやめ・団体の停止と、手伝いの応募(migrations/v2_45 の 3 つの trigger)。実行: npm run test:units
// 移行をすべて流した DB で、本物の withdraw_person(v2_29)と stop_supporting(v2_36)を動かす。
//   1. 募集が 0 件のとき、trigger があってもなくても、同じ結果になる
//   2. 応募した人・団体が抜けたときに、取り消す物・消す物・残す物
//   3. 戻し方(trigger を外す・流し直す)
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { recruitmentDb, id, today, COORDINATOR, JOB, JOB_B, NAME, ORG, OTHER_JOB, OTHER_ORG, P } from './recruitmentFixture'

const MIGRATION = 'v2_45_recruitments.sql'
const db = recruitmentDb('recruitmentWithdrawalDb', 55447)
const old = recruitmentDb('recruitmentWithdrawalDb(前の版)', 55448, MIGRATION)
const { skip, ok } = db
before(() => { if (!skip) { db.start(); old.start() } })
after(() => { if (!skip) { db.stop(); old.stop() } })
beforeEach(() => { if (!skip) db.reset() })

// 相談・申し出・やりとり・社会貢献の記録・同意のある人たち
const LIFE = `
  INSERT INTO cases (id, title, description_free, owner_user_id, status, display_id) VALUES ('${id(51)}', '題', '本文', '${P.相談者}', 'MATCHED', 'C-1'), ('${id(52)}', '題', '本文', '${P.相談者}', 'OPEN', 'C-2'), ('${id(53)}', '題', '本文', '${P.花子}', 'OPEN', 'C-3');
  INSERT INTO offers (id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES
    ('${id(61)}', '${id(51)}', 'INDIVIDUAL', '${P.花子}', NULL, '${P.花子}', '手伝います', 'ACCEPTED', 1, now()), ('${id(62)}', '${id(51)}', 'ORGANIZATION', '${P.管理者}', '${ORG}', '${P.管理者}', '手伝います', 'ACCEPTED', 2, now()),
    ('${id(63)}', '${id(52)}', 'INDIVIDUAL', '${P.花子}', NULL, '${P.花子}', '手伝います', 'PENDING', NULL, NULL), ('${id(64)}', '${id(53)}', 'ORGANIZATION', '${P.他団体の管理者}', '${OTHER_ORG}', '${P.他団体の管理者}', '手伝います', 'PENDING', NULL, NULL);
  INSERT INTO messages (id, case_id, sender_user_id, content, sender_display_name_snapshot, sender_role_snapshot) VALUES ('${id(71)}', '${id(51)}', '${P.花子}', 'やりとり', '${NAME.花子}', 'SUPPORTER');
  INSERT INTO contributions (id, user_id, case_id, kind, points) VALUES ('${id(81)}', '${P.花子}', '${id(51)}', 'RESOLVED', 1);
  INSERT INTO record_publications (user_id, token) VALUES ('${P.花子}', 'abcdefghijklmnopqrstuv');
  UPDATE organization_memberships SET public_name = '公開 花子' WHERE user_id = '${P.メンバー}';
  UPDATE supporter_profiles SET photo_path = user_id || '/${id(91)}.jpg' WHERE user_id = '${P.花子}'`

const OPERATIONS: Record<string, string> = {
  個人の支え手の退会: `SELECT withdraw_person('${P.花子}', '{}', false, false)`,
  '個人の支え手の退会(すべて消す)': `SELECT withdraw_person('${P.花子}')`,
  相談者の退会: `SELECT withdraw_person('${P.相談者}', '{}', true, false)`,
  '最後の 1 人の退会(団体が閉じる)': `SELECT withdraw_person('${P.他団体の管理者}')`,
  '管理者の退会(引き継ぐ)': `SELECT withdraw_person('${P.管理者}', (SELECT jsonb_build_object(organization_id, id) FROM organization_memberships WHERE user_id = '${P.メンバー}'))`,
  '管理者の退会(引き継ぐ人を選んでいない)': `SELECT withdraw_person('${P.管理者}')`,
  '2 回目の退会': `SELECT withdraw_person('${P.花子}'); SELECT withdraw_person('${P.花子}')`,
  利用の停止と解除: `UPDATE users SET is_suspended = true WHERE id = '${P.花子}'; UPDATE users SET is_suspended = false WHERE id = '${P.花子}'`,
  '18歳未満への変更': `UPDATE users SET age_years = 17, age_base_date = ${today} WHERE id = '${P.花子}'`,
  支え手の登録の停止: `UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`,
  支えるのをやめる: `SELECT stop_supporting('${P.花子}', NULL); SELECT stop_supporting('${P.管理者}', '${ORG}')`,
  団体の停止と解除: `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'; UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${ORG}'`,
  契約だけの団体を閉じる: `UPDATE organizations SET status = 'ARCHIVED' WHERE id = '${COORDINATOR}'`,
  申し込みの中身の変更: `UPDATE organizations SET application = '{"purpose":"SUPPORT","x":1}' WHERE id = '${OTHER_ORG}'`,
  利用者の行を消す: `DELETE FROM users WHERE id = '${P.次郎}'`,
}

test('募集が 0 件のとき、どの操作も、この移行の前と同じ答え・同じ結果になる', { skip }, () => {
  // すべての表の中身(地域の一覧は除く)。時刻と、DB が付ける番号は、流すたびに変わるので伏せる
  const tables = old.ok(`SELECT string_agg(c.relname, ',' ORDER BY c.relname) FROM pg_class c WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname NOT IN ('municipalities', 'regions')`).split(',')
  const steady = (row: string) => row.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.\d]*([+-]\d\d(:\d\d)?)?/g, '時刻').replace(/(USR|ADM|ORG)-\d+/g, '番号').replace(/(?!00000000)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'id')
  const all = tables.map((t) => `SELECT '${t} ' || to_jsonb(r)::text FROM ${t} r`).join(' UNION ALL ')
  const dump = (d: typeof db) => d.ok(all).split('\n').map(steady).sort()
  for (const [name, operation] of Object.entries(OPERATIONS)) {
    const [now, then] = [db, old].map((d) => {
      d.people()
      d.ok(LIFE)
      const start = dump(d)
      // アプリと同じ service_role で動かす(root では、権限が外れていても気づけない。#275)。stop_supporting は、退会の中からだけ動く
      const answer = d.sql(operation, operation.includes('stop_supporting') ? undefined : 'service_role').replace(/^ERROR[^]*/, 'ERROR')
      return { answer, start, end: dump(d) }
    })
    assert.notEqual(now.answer, 'ERROR', name)
    assert.equal(now.answer, then.answer, name)
    assert.deepEqual(now.end, then.end, name)
    // 比べる物が空でないこと
    if (!name.startsWith('利用の停止と解除') && !name.includes('選んでいない')) assert.notDeepEqual(now.end, now.start, name)
  }
})

// 花子: 返事を待つ応募・決まった参加・決まったまま過ぎた手伝い・見送られた応募 / 次郎: 花子と同じ募集で決まった参加
const PAST = id(34), SEEN = id(35), REPLY = [id(61), id(62), id(63)]
function apps() {
  db.job(PAST)
  db.job(SEEN)
  const waiting = db.applied(OTHER_JOB, P.花子), confirmed = db.applied(JOB_B, P.花子), past = db.applied(PAST, P.花子), declined = db.applied(SEEN, P.花子), other = db.applied(JOB_B, P.次郎)
  for (const a of [confirmed, past, other]) db.decide(a, 'CONFIRM')
  db.decide(declined, 'DECLINE')
  ok(`UPDATE recruitments SET held_on = ${today} - 3, apply_by = ${today} - 5 WHERE id = '${PAST}';
    INSERT INTO recruitment_messages (id, application_id, sender_user_id, side, content) VALUES ('${REPLY[0]}', '${confirmed}', '${P.花子}', 'PERSON', '花子の文'), ('${REPLY[1]}', '${confirmed}', '${P.管理者}', 'ORGANIZATION', '団体の文'), ('${REPLY[2]}', '${other}', '${P.管理者}', 'ORGANIZATION', '次郎への文')`)
  return { waiting, confirmed, past, declined, other }
}
const talk = () => ok('SELECT string_agg(content, \',\' ORDER BY id) FROM recruitment_messages')

test('応募した人が退会すると、すべての応募の写しとやりとりが消え、決まっていた参加は団体に知らせる印が付く', { skip }, () => {
  const a = apps()
  assert.match(ok(`SELECT withdraw_person('${P.花子}', '{}', false, false)`), /"ok": true/)
  assert.deepEqual([db.state(a.waiting), db.state(a.confirmed), db.state(a.past), db.state(a.declined)], ['CANCELLED SYSTEM', 'CANCELLED SYSTEM ORGANIZATION', 'CANCELLED SYSTEM', 'DECLINED'])
  assert.deepEqual([a.waiting, a.confirmed, a.past, a.declined].map(db.copy), ['', '', '', ''])
  // 表のどこにも、名前も登録の中身も残らない
  assert.doesNotMatch(ok('SELECT json_agg(x) FROM recruitment_applications x'), new RegExp(`${NAME.花子}|COMPANY:4`))
  assert.deepEqual([db.state(a.other), db.copy(a.other), talk()], ['CONFIRMED', NAME.次郎, '次郎への文'])
  assert.equal(db.jobState(JOB_B), 'OPEN')
})

test('利用停止・18歳未満への変更・登録の停止と取りやめでは、これからの応募だけを取り消し、写しは残す', { skip }, () => {
  for (const change of [`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, `UPDATE users SET age_years = 17 WHERE id = '${P.花子}'`, `UPDATE users SET role = 'ADMIN' WHERE id = '${P.花子}'`,
    `UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`, `DELETE FROM supporter_profiles WHERE user_id = '${P.花子}'`]) {
    db.reset()
    const a = apps()
    ok(change, 'service_role')
    assert.deepEqual([db.state(a.waiting), db.state(a.confirmed), db.state(a.past), db.state(a.declined), db.state(a.other)], ['CANCELLED SYSTEM', 'CANCELLED SYSTEM ORGANIZATION', 'CONFIRMED', 'DECLINED', 'CONFIRMED'], change)
    assert.deepEqual([db.copy(a.confirmed), talk()], [NAME.花子, '花子の文,団体の文,次郎への文'], change)
  }
  // 支えられるままの変更では、何も起きない
  db.reset()
  const a = apps()
  ok(`UPDATE users SET age_years = 18, age_base_date = ${today} WHERE id = '${P.花子}'; UPDATE users SET is_suspended = false WHERE id = '${P.花子}'; UPDATE users SET display_name = 'かえた' WHERE id = '${P.花子}'`)
  assert.deepEqual([db.state(a.waiting), db.state(a.confirmed)], ['APPLIED', 'CONFIRMED'])
})

test('団体が止まる・閉じると、これからの募集が中止になり、応募した人に知らせる印が付く。もう一度承認しても戻らない', { skip }, () => {
  const stops = [`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, `UPDATE organizations SET status = 'ARCHIVED' WHERE id = '${ORG}'`, `UPDATE organizations SET application = '{"purpose":"CONSULT"}', vetting_status = 'NOT_APPLIED' WHERE id = '${ORG}'`,
    `SELECT withdraw_person('${P.メンバー}'); SELECT withdraw_person('${P.管理者}')`]
  for (const stop of stops) {
    db.reset()
    const a = apps()
    ok(stop, 'service_role')
    assert.deepEqual([db.jobState(JOB), db.jobState(JOB_B), db.jobState(PAST), db.jobState(OTHER_JOB)], ['CANCELLED SYSTEM', 'CANCELLED SYSTEM', 'OPEN', 'OPEN'], stop)
    assert.deepEqual([db.state(a.waiting), db.state(a.confirmed), db.state(a.past), db.state(a.declined), db.state(a.other)], ['APPLIED', 'CANCELLED SYSTEM PERSON', 'CONFIRMED', 'DECLINED', 'CANCELLED SYSTEM PERSON'], stop)
    ok(`UPDATE organizations SET vetting_status = 'APPROVED', status = 'ACTIVE', application = '{}' WHERE id = '${ORG}'`)
    assert.deepEqual([db.jobState(JOB_B), db.state(a.confirmed)], ['CANCELLED SYSTEM', 'CANCELLED SYSTEM PERSON'], stop)
  }
})

test('募集を出したメンバーが退会しても、募集・応募・団体の文は残る', { skip }, () => {
  const a = apps()
  ok(`UPDATE recruitments SET created_by_user_id = '${P.メンバー}'; UPDATE recruitment_messages SET sender_user_id = '${P.メンバー}' WHERE side = 'ORGANIZATION'`)
  assert.match(ok(`SELECT withdraw_person('${P.メンバー}')`), /"ok": true/)
  assert.deepEqual([db.jobState(JOB_B), db.state(a.confirmed), talk()], ['OPEN', 'CONFIRMED', '花子の文,団体の文,次郎への文'])
})

test('応募した人・募集を出した人の行を消しても、止まらない(テスト用の利用者を片付けるとき)', { skip }, () => {
  apps()
  ok(`DELETE FROM users WHERE id = '${P.花子}'`)
  assert.equal(ok('SELECT count(*) FROM recruitment_applications'), '1')
  assert.equal(talk(), '次郎への文')
  ok(`UPDATE recruitments SET created_by_user_id = '${P.メンバー}' WHERE id = '${JOB}'; DELETE FROM users WHERE id = '${P.メンバー}'`)
  assert.equal(ok(`SELECT created_by_user_id IS NULL FROM recruitments WHERE id = '${JOB}'`), 't')
})

test('移行の冒頭に書いた 3 行で trigger が外れ、流し直すと戻る', { skip }, () => {
  const head = readFileSync(join(process.cwd(), 'migrations', MIGRATION), 'utf8').split('BEGIN;')[0]
  const undo = head.match(/DROP TRIGGER IF EXISTS \w+ ON \w+;/g) ?? []
  assert.equal(undo.length, 3)
  const triggers = () => ok(`SELECT count(*) FROM pg_trigger WHERE tgname IN ('end_applications_of_person', 'end_applications_of_supporter', 'cancel_recruitments_of_organization')`)
  const a = apps()
  ok(undo.join('\n'))
  assert.equal(triggers(), '0')
  assert.match(ok(`SELECT withdraw_person('${P.花子}')`, 'service_role'), /"ok": true/)
  assert.equal(db.state(a.waiting), 'APPLIED')
  // 流し直しても、入っている行は変わらない
  const rows = () => ok('SELECT json_agg(x ORDER BY id) FROM recruitment_applications x')
  const saved = rows()
  db.migrate(MIGRATION)
  assert.deepEqual([triggers(), rows()], ['3', saved])
})

test('手引き §5.9 の SQL で、trigger を外していたあいだの退会・停止を片付けられる', { skip }, () => {
  const sql = readFileSync('docs/operations.md', 'utf8').split('### 5.9 ')[1].match(/```sql\n([\s\S]*?)```/)![1]
  const undo = readFileSync(join(process.cwd(), 'migrations', MIGRATION), 'utf8').match(/^--\s+DROP TRIGGER IF EXISTS \w+ ON \w+;/gm)!.map((l) => l.slice(2)).join('\n')
  const changes = [`SELECT withdraw_person('${P.花子}')`, `UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, `UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`,
    `DELETE FROM supporter_profiles WHERE user_id = '${P.花子}'`, `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, 'SELECT 1']
  for (const change of changes) {
    const result = (off: boolean) => {
      db.reset()
      const a = apps()
      if (off) ok(undo)
      ok(change)
      if (off) { db.migrate(MIGRATION); ok(sql); ok(sql) }
      return [...Object.values(a).map((x) => [db.state(x), db.copy(x)]), talk(), db.jobState(JOB), db.jobState(JOB_B), db.jobState(PAST), db.jobState(OTHER_JOB)]
    }
    assert.deepEqual(result(true), result(false), change)
  }
})
