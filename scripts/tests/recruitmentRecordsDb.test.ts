// 手伝いの参加が決まったあとの、DB の決まり(migrations/v2_46)。移行をすべて流した使い捨ての Postgres で、本物の関数を動かす。実行: npm run test:units
//   1. 来てくれた・来なかったの確定と、ほかの操作との重なり(2 つの接続で同時に流す)
//   2. 社会貢献の記録: 追記だけ・1 つの応募に 1 行・前からある行と数を変えない・取り消し
//   3. 運営が「来なかった」の誤りを直す・確定が残っている募集の知らせ
//   4. 90 日の片付け: 日付の境目(日本時間)・消す物と残す物・途中で止まったあとの続き
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { recruitmentDb, id, today, JOB, JOB_B, LIFE, NAME, ORG, OTHER_JOB, OTHER_ORG, P } from './recruitmentFixture'

const db = recruitmentDb('recruitmentRecordsDb', 55453)
const { skip, ok, sql, rpc } = db
before(() => { if (!skip) { db.start(); db.migrate('v2_46_recruitment_records.sql') } })
after(() => { if (!skip) db.stop() })
beforeEach(() => { if (!skip) db.reset() })

// 参加が決まった応募。手伝いの日は当日にする
function confirmed(user: string = P.花子, job = JOB_B): string {
  const app = db.applied(job, user)
  assert.equal(db.decide(app, 'CONFIRM').ok, true)
  ok(`UPDATE recruitments SET apply_by = ${today}, held_on = ${today} WHERE id = '${job}'`)
  return app
}

test('確定: 手伝いの日の当日からできる。二重に押しても記録は 1 行で、来なかった人には付かない。あとから変えられない', { skip }, () => {
  const [a, b] = [db.applied(JOB_B, P.花子), db.applied(JOB_B, P.次郎)]
  assert.deepEqual(db.settle(a, true), { error: 'CHANGED', status: 'APPLIED' })
  for (const x of [a, b]) db.decide(x, 'CONFIRM')
  ok(`UPDATE recruitments SET held_on = ${today} + 1, apply_by = ${today} WHERE id = '${JOB_B}'`)
  assert.deepEqual([db.settle(a, true), db.helped(a)], [{ error: 'NOT_YET' }, ''])
  ok(`UPDATE recruitments SET held_on = ${today} WHERE id = '${JOB_B}'`)
  assert.deepEqual([db.settle(a, true, P.メンバー), db.settle(b, false, P.メンバー)], [{ ok: true, status: 'ATTENDED' }, { ok: true, status: 'ABSENT' }])
  for (const again of [true, false]) assert.deepEqual([db.settle(a, again), db.settle(b, again)], [{ error: 'CHANGED', status: 'ATTENDED' }, { error: 'CHANGED', status: 'ABSENT' }])
  assert.deepEqual([db.helped(a), db.helped(b)], [`HELPED ${P.花子}`, ''])
  // 確定したあとは、取り消しも、参加をやめることもできない
  assert.deepEqual([db.decide(a, 'CANCEL'), db.leave(a, P.花子, 'CONFIRMED')], [{ error: 'CHANGED', status: 'ATTENDED' }, { error: 'CHANGED', status: 'ATTENDED' }])
  // だれが確定したかだけを残し、応募した人の名前は残さない
  assert.equal(ok(`SELECT string_agg(actor_user_id || ' ' || (metadata ->> 'attended'), ',' ORDER BY metadata ->> 'attended') FROM audit_logs WHERE action = 'recruitment.settle'`), `${P.メンバー} false,${P.メンバー} true`)
  assert.doesNotMatch(ok('SELECT json_agg(x) FROM audit_logs x'), /本名/)
})

test('確定できるのは、手伝いの日の日本時間 0 時から。先の日時を渡しても早くはならない', { skip }, () => {
  // 日本時間の 2026-03-10 0:00 は、UTC の 3/9 15:00。時刻を渡して確かめるので、テストを流す時刻によらない
  const at = (app: string, now: string) => rpc(`settle_attendance('${app}', '${ORG}', '${P.管理者}', true, '${now}')`)
  const app = db.applied(JOB_B, P.花子)
  db.decide(app, 'CONFIRM')
  ok(`UPDATE recruitments SET apply_by = '2026-03-01', held_on = '2026-03-10' WHERE id = '${JOB_B}'`)
  for (const early of ['2026-03-09T00:00:00Z', '2026-03-09T14:59:59Z']) assert.deepEqual([at(app, early), db.helped(app)], [{ error: 'NOT_YET' }, ''], early)
  assert.deepEqual(at(app, '2026-03-09T15:00:00Z'), { ok: true, status: 'ATTENDED' })
  const other = db.applied(JOB, P.次郎)
  db.decide(other, 'CONFIRM')
  assert.deepEqual(at(other, '2099-01-01T00:00:00Z'), { error: 'NOT_YET' })
})

test('期限までの手伝いは、参加が決まったあといつでも確定できる', { skip }, () => {
  const job = id(41)
  db.job(job, { date_kind: "'UNTIL'", starts_at: 'NULL', ends_at: 'NULL' })
  const app = db.applied(job, P.花子)
  assert.deepEqual(db.settle(app, true), { error: 'CHANGED', status: 'APPLIED' })
  db.decide(app, 'CONFIRM')
  assert.deepEqual(db.settle(app, true), { ok: true, status: 'ATTENDED' })
})

test('確定できないとき: 取り消した人・退会した人・ほかの団体・止まった団体・自分の分・片付けたあと・無い応募', { skip }, () => {
  const cases: [string, (app: string) => unknown, object, string?][] = [
    ['本人が参加を取り消した', (a) => db.leave(a, P.花子, 'CONFIRMED'), { error: 'CHANGED', status: 'CANCELLED' }],
    ['団体が参加を取り消した', (a) => db.decide(a, 'CANCEL'), { error: 'CHANGED', status: 'CANCELLED' }],
    ['募集が中止になった', () => rpc(`cancel_recruitments(ARRAY['${JOB_B}']::uuid[], 'ADMIN')`), { error: 'CHANGED', status: 'CANCELLED' }],
    ['退会した', () => ok(`SELECT withdraw_person('${P.花子}', '{}', false, false)`), { error: 'CHANGED', status: 'CANCELLED' }],
    ['利用を止められた', () => ok(`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`), { error: 'CHANGED', status: 'CANCELLED' }],
    ['団体が止まった', () => ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`), { error: 'NOT_LISTED' }],
    ['自分の分(あとで団体のメンバーになった)', () => ok(`INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${ORG}', '${P.花子}', 'MEMBER', 'ACTIVE')`), { error: 'OWN_APPLICATION' }, P.花子],
    ['90 日の片付けのあと', () => ok(`UPDATE recruitments SET erased_at = now() WHERE id = '${JOB_B}'`), { error: 'FINISHED' }],
  ]
  for (const [name, change, answer, actor] of cases) {
    db.reset()
    const app = confirmed()
    change(app)
    assert.deepEqual(db.settle(app, true, actor), answer, name)
    assert.equal(db.helped(app), '', name)
  }
  db.reset()
  const app = confirmed()
  assert.deepEqual([db.settle(app, true, P.他団体の管理者, OTHER_ORG), db.settle(id(99), true)], [{ error: 'NOT_FOUND' }, { error: 'NOT_FOUND' }])
  assert.deepEqual(rpc(`settle_attendance('${app}', '${ORG}', '${P.管理者}', NULL)`), { error: 'INVALID' })
  // v2_45 の trigger を外しているあいだに退会した人も、確定できない
  ok('ALTER TABLE users DISABLE TRIGGER end_applications_of_person; ALTER TABLE supporter_profiles DISABLE TRIGGER end_applications_of_supporter')
  ok(`SELECT withdraw_person('${P.花子}', '{}', false, false)`)
  ok('ALTER TABLE users ENABLE TRIGGER end_applications_of_person; ALTER TABLE supporter_profiles ENABLE TRIGGER end_applications_of_supporter')
  assert.deepEqual([db.settle(app, true), db.state(app), db.helped(app)], [{ error: 'CHANGED', status: 'CONFIRMED' }, 'CONFIRMED', ''])
  // 手伝いの日が過ぎてから止められた人の分は、事実のとおり確定できる。応募のあとでメンバーになった人の分は、ほかのメンバーなら確定できる
  db.reset()
  const [past, joined] = [confirmed(P.花子), confirmed(P.次郎, JOB)]
  ok(`UPDATE recruitments SET apply_by = ${today} - 3, held_on = ${today} - 2 WHERE id = '${JOB_B}'; UPDATE users SET is_suspended = true WHERE id = '${P.花子}';
    INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${ORG}', '${P.次郎}', 'MEMBER', 'ACTIVE')`)
  assert.deepEqual([db.settle(past, true).ok, db.settle(joined, true).ok], [true, true])
})

test('確定が、二重の確定・参加の取り消し・退会・団体の停止・片付けと重なっても、先に済んだほうに合わせ、記録は 1 行まで', { skip }, async () => {
  const settle = (app: string, attended = true) => `SELECT settle_attendance('${app}', '${ORG}', '${P.管理者}', ${attended})`
  const withdraw = `SELECT withdraw_person('${P.花子}', '{}', false, false)`
  const HELPED = `HELPED ${P.花子}`
  type Case = [string, (app: string) => [string, string], RegExp, string, string]
  const cases: Case[] = [
    ['来てくれたを 2 回', (a) => [settle(a), settle(a)], /CHANGED.*ATTENDED/, 'ATTENDED', HELPED],
    ['来てくれたと来なかった', (a) => [settle(a), settle(a, false)], /CHANGED.*ATTENDED/, 'ATTENDED', HELPED],
    ['来なかったと来てくれた', (a) => [settle(a, false), settle(a)], /CHANGED.*ABSENT/, 'ABSENT', ''],
    ['本人の取り消しが先', (a) => [`SELECT leave_recruitment('${a}', '${P.花子}', 'CONFIRMED')`, settle(a)], /CHANGED.*CANCELLED/, 'CANCELLED PERSON', ''],
    ['確定が先、本人の取り消しがあと', (a) => [settle(a), `SELECT leave_recruitment('${a}', '${P.花子}', 'CONFIRMED')`], /CHANGED.*ATTENDED/, 'ATTENDED', HELPED],
    ['退会が先', (a) => [withdraw, settle(a)], /CHANGED.*CANCELLED/, 'CANCELLED SYSTEM ORGANIZATION', ''],
    ['確定が先、退会があと', (a) => [settle(a), withdraw], /"ok": true/, 'ATTENDED', HELPED],
    ['団体の停止が先', (a) => [`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, settle(a)], /NOT_LISTED/, 'CANCELLED SYSTEM PERSON', ''],
  ]
  for (const [name, pair, answer, state, helped] of cases) {
    db.reset()
    const app = confirmed()
    const [first, second] = pair(app)
    assert.match(await db.overlapping(first, second), answer, name)
    assert.deepEqual([db.state(app), db.helped(app)], [state, helped], name)
  }
  // 片付けとの重なり。片付けは、確定の途中の募集を待たずに飛ばし、次の回で消す
  db.reset()
  const app = confirmed()
  ok(`UPDATE recruitments SET apply_by = ${today} - 95, held_on = ${today} - 95 WHERE id = '${JOB_B}'`)
  assert.equal(await db.overlapping(settle(app), 'SELECT erase_finished_recruitments()'), '0')
  assert.deepEqual([db.helped(app), db.copy(app)], [HELPED, NAME.花子])
  assert.equal(ok('SELECT erase_finished_recruitments()', 'service_role'), '1')
  assert.deepEqual([db.state(app), db.helped(app), db.copy(app)], ['ATTENDED', HELPED, ''])
})

test('記録は追記だけ。手伝いの行は、相談・所属・指標・点を持てず、1 つの応募に 1 行', { skip }, () => {
  ok(LIFE)
  const app = confirmed()
  db.settle(app, true)
  const insert = (columns: string, values: string) => sql(`INSERT INTO contributions (user_id, ${columns}) VALUES ('${P.花子}', ${values})`, 'service_role')
  const other = confirmed(P.次郎, JOB)
  for (const [columns, values, error] of [
    ['kind', "'HELPED'", /contributions_helped/], ['kind, recruitment_application_id', `'HELPED', '${app}'`, /idx_contributions_helped_once/], ['kind, recruitment_application_id', `'RESOLVED', '${other}'`, /contributions_helped/],
    ['kind, recruitment_application_id, case_id', `'HELPED', '${other}', '${id(51)}'`, /contributions_helped/], ['kind, recruitment_application_id, organization_id', `'HELPED', '${other}', '${ORG}'`, /contributions_helped/],
    ['kind, recruitment_application_id, points', `'HELPED', '${other}', 1`, /contributions_helped/], ['kind, recruitment_application_id, indicator_codes', `'HELPED', '${other}', '{4.4.1}'`, /contributions_helped/],
    ['kind, recruitment_application_id, points', `'CORRECTION', '${app}', -1`, /contributions_helped/], ['kind, recruitment_application_id', `'HELPED', '${id(99)}'`, /foreign key/], ['kind', "'なにか'", /contributions_kind_check/],
  ] as const) assert.match(insert(columns, values), error, `${columns} ${values}`)
  assert.match(sql(`UPDATE contributions SET created_at = now() WHERE kind = 'HELPED'`), /append-only/)
  assert.match(sql(`UPDATE contributions SET recruitment_application_id = NULL WHERE kind = 'HELPED'`), /append-only/)
  // 手伝いの記録がある人の行も、消せる(テスト用の利用者を片付けるとき)
  db.settle(other, true)
  assert.equal(db.helped(other), `HELPED ${P.次郎}`)
  ok(`DELETE FROM users WHERE id = '${P.次郎}'`)
  assert.equal(db.helped(other), '')
})

test('前からある記録の行・解決の記録・指標の数・団体の公開の数は、移行でも、手伝いの確定と取り消しでも変わらない', { skip }, () => {
  ok(LIFE)
  ok(`INSERT INTO case_indicators (case_id, indicator_code, status, source) VALUES ('${id(51)}', '4.4.1', 'CONFIRMED', 'ADMIN');
    INSERT INTO supporter_badges (case_id, supporter_user_id, supporter_organization_id, given_by_user_id, badge_key) VALUES ('${id(51)}', '${P.管理者}', '${ORG}', '${P.相談者}', 'x');
    INSERT INTO contributions (user_id, case_id, kind) VALUES ('${P.花子}', '${id(51)}', 'THANKS');
    UPDATE cases SET status = 'RESOLVED', resolved_at = now() WHERE id = '${id(51)}'; SELECT record_case_resolution('${id(51)}')`)
  const seen = () => [
    ok(`SELECT json_agg(to_jsonb(c) - 'recruitment_application_id' ORDER BY id) FROM contributions c WHERE recruitment_application_id IS NULL`),
    ok(`SELECT json_agg(x) FROM public_supporter_counts(ARRAY['${ORG}', '${OTHER_ORG}']::uuid[]) x`),
    ok('SELECT json_agg(x ORDER BY id) FROM case_indicators x'), ok('SELECT json_agg(x ORDER BY id) FROM supporter_badges x'),
  ]
  const start = seen()
  assert.match(start[1], /"resolved_cases":1,"thanks":1/)
  db.migrate('v2_46_recruitment_records.sql')
  assert.deepEqual(seen(), start)
  const app = confirmed()
  db.settle(app, true)
  assert.deepEqual(seen(), start)
  // もう一度解決の記録を付け直しても、手伝いの行に引きずられない
  ok(`SELECT record_case_resolution('${id(51)}')`, 'service_role')
  assert.deepEqual(seen(), start)
  rpc(`revoke_help_record('${app}', '${P.運営}', '虚偽のため')`)
  assert.deepEqual(seen(), start)
})

test('取り消し: 運営だけができ、理由が要る。記録の行は消さず、2 回目は何もしない', { skip }, () => {
  const [app, absent] = [confirmed(P.花子), confirmed(P.次郎)]
  db.settle(app, true)
  db.settle(absent, false)
  const revoke = (a = app, actor = P.運営, reason = "'虚偽の記録'") => rpc(`revoke_help_record('${a}', '${actor}', ${reason})`)
  assert.deepEqual([revoke(app, P.管理者), revoke(app, P.運営, "' '"), revoke(app, P.運営, 'NULL'), revoke(absent), revoke(id(99))], [{ error: 'NOT_ALLOWED' }, { error: 'INVALID' }, { error: 'INVALID' }, { error: 'NOT_FOUND' }, { error: 'NOT_FOUND' }])
  assert.equal(db.helped(app), `HELPED ${P.花子}`)
  assert.deepEqual([revoke(), revoke()], [{ ok: true, repeated: false }, { ok: true, repeated: true }])
  assert.deepEqual([db.helped(app), db.state(app)], [`HELPED ${P.花子},CORRECTION ${P.花子}`, 'ATTENDED'])
  assert.equal(ok(`SELECT string_agg(metadata ->> 'reason', ',') FROM audit_logs WHERE action = 'admin.help_record_revoke'`), '虚偽の記録')
})

test('来なかったの誤りを直す: 運営だけができ、理由が要る。来てくれたになり、記録が 1 行だけ付く', { skip }, async () => {
  const correct = (a: string, actor = P.運営, reason = "'団体の押し間違い'") => rpc(`correct_absence('${a}', '${actor}', ${reason})`)
  const [app, other] = [confirmed(P.花子), confirmed(P.次郎)]
  assert.deepEqual(correct(app), { error: 'CHANGED', status: 'CONFIRMED' })
  db.settle(app, false)
  const settledAt = () => ok(`SELECT settled_at FROM recruitment_applications WHERE id = '${app}'`)
  const before = settledAt()
  assert.deepEqual([correct(app, P.管理者), correct(app, P.運営, "' '"), correct(app, P.運営, 'NULL'), correct(id(99))], [{ error: 'NOT_ALLOWED' }, { error: 'INVALID' }, { error: 'INVALID' }, { error: 'NOT_FOUND' }])
  assert.deepEqual([db.state(app), db.helped(app)], ['ABSENT', ''])
  assert.deepEqual([correct(app), correct(app)], [{ ok: true, repeated: false }, { ok: true, repeated: true }])
  assert.deepEqual([db.state(app), db.helped(app), settledAt()], ['ATTENDED', `HELPED ${P.花子}`, before])
  assert.equal(ok(`SELECT string_agg(actor_user_id || ' ' || organization_id || ' ' || (metadata ->> 'reason'), ',') FROM audit_logs WHERE action = 'admin.absence_correct'`), `${P.運営} ${ORG} 団体の押し間違い`)
  // はじめから来てくれた人には、何も足さない
  db.settle(other, true)
  assert.deepEqual([correct(other), db.helped(other)], [{ ok: true, repeated: true }, `HELPED ${P.次郎}`])
  // 直したあとで記録を取り消せる。取り消した記録は、この関数では戻らない
  rpc(`revoke_help_record('${app}', '${P.運営}', '虚偽のため')`)
  assert.deepEqual([correct(app), db.helped(app)], [{ error: 'REVOKED' }, `HELPED ${P.花子},CORRECTION ${P.花子}`])
  // 退会した人・90 日の片付けのあとは断る
  for (const [change, error] of [[`SELECT withdraw_person('${P.花子}', '{}', false, false)`, 'WITHDRAWN'], [`UPDATE recruitments SET apply_by = ${today} - 90, held_on = ${today} - 90 WHERE id = '${JOB_B}'; SELECT erase_finished_recruitments()`, 'FINISHED']]) {
    db.reset()
    const a = confirmed()
    db.settle(a, false)
    ok(change)
    assert.deepEqual([correct(a), db.state(a), db.helped(a)], [{ error }, 'ABSENT', ''])
  }
  // 同時に 2 回流しても 1 行。退会と重なったら、先に済んだほうに合わせる
  const call = (a: string) => `SELECT correct_absence('${a}', '${P.運営}', '団体の押し間違い')`
  const withdraw = `SELECT withdraw_person('${P.花子}', '{}', false, false)`
  for (const [first, second, answer, helped] of [[call, call, /"repeated": true/, `HELPED ${P.花子}`], [() => withdraw, call, /WITHDRAWN/, '']] as const) {
    db.reset()
    const a = confirmed()
    db.settle(a, false)
    assert.match(await db.overlapping(first(a), second(a)), answer)
    assert.equal(db.helped(a), helped)
  }
})

test('確定が残っている募集の知らせ: 手伝いの日から 3 日の境目(日本時間)から、1 度だけ取り出す。応募の状態は変えない', { skip }, async () => {
  const take = (now?: string, limit = 200) => (rpc(`take_settle_reminders(${now ? `'${now}'` : 'now()'}, ${limit})`) as unknown as { id: string }[]).map((r) => r.id)
  // 2026-03-10 の 3 日あとは 3/13。日本時間の 3/13 0:00 は、UTC の 3/12 15:00
  const app = finished(41, "'2026-03-10'")
  for (const early of ['2026-03-10T00:00:00Z', '2026-03-12T14:59:59Z']) assert.deepEqual(take(early), [], early)
  assert.deepEqual([take('2026-03-12T15:00:00Z'), take('2026-03-12T15:00:00Z'), take('2026-04-01T00:00:00Z')], [[id(41)], [], []])
  assert.deepEqual([db.state(app), db.copy(app) !== '', db.helped(app)], ['CONFIRMED', true, ''])
  // 期限までの手伝いは、期限の日から数える。先の日時を渡しても早くはならない
  finished(42, `${today} - 2`)
  finished(43, `${today} - 3`)
  ok(`UPDATE recruitments SET date_kind = 'UNTIL', starts_at = NULL, ends_at = NULL WHERE id IN ('${id(42)}', '${id(43)}')`)
  assert.deepEqual([take('2099-01-01T00:00:00Z'), take()], [[id(43)], []])
  assert.equal(rpc('take_settle_reminders()').length, 0)
  // 取り出さない物: 全員を確定した・参加が決まった人がいない・中止した・止まった団体・90 日の片付けの日
  db.reset()
  const [settled, left, , , ] = [finished(44, `${today} - 5`), finished(45, `${today} - 5`), finished(46, `${today} - 5`), finished(47, `${today} - 90`), finished(48, `${today} - 89`)]
  db.settle(settled, false)
  ok(`UPDATE recruitment_applications SET status = 'CANCELLED', cancelled_by = 'PERSON' WHERE id = '${left}'; UPDATE recruitments SET status = 'CANCELLED', cancelled_by = 'ADMIN' WHERE id = '${id(46)}'`)
  assert.deepEqual(take(), [id(48)])
  db.reset()
  finished(49, `${today} - 5`)
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`)
  assert.deepEqual(take(), [])
  // 1 人でも残っていれば知らせる。件数を超えた分は、次の回が古い順に続ける
  db.reset()
  for (const [n, days] of [[51, 4], [52, 9], [53, 6]]) finished(n, `${today} - ${days}`)
  assert.deepEqual([take(undefined, 1), take(undefined, 1), take()], [[id(52)], [id(53)], [id(51)]])
  // 同時に 2 回動いても、1 回だけ
  finished(54, `${today} - 4`)
  assert.equal(await db.overlapping('SELECT take_settle_reminders()', 'SELECT take_settle_reminders()'), '[]')
  assert.deepEqual(take(), [])
})

// 参加が決まり、やりとりが 1 通ある応募を、手伝いの日が held の募集に作る
function finished(n: number, held: string, user: string = P.花子): string {
  const job = id(n)
  db.job(job)
  const app = db.apply(job, user, [true, true, true], 'ひとこと').application_id as string
  db.decide(app, 'CONFIRM')
  ok(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${app}', '${user}', 'PERSON', 'やりとり'); UPDATE recruitments SET apply_by = ${held}, held_on = ${held} WHERE id = '${job}'`)
  return app
}
const talks = (app: string) => ok(`SELECT count(*) FROM recruitment_messages WHERE application_id = '${app}'`)

test('片付け: 手伝いの日から 90 日の境目は、日本時間の 0 時', { skip }, () => {
  // 2026-01-01 の 90 日あとは 2026-04-01。日本時間の 4/1 0:00 は、UTC の 3/31 15:00
  const app = finished(41, "'2026-01-01'")
  const erase = (now: string) => ok(`SELECT erase_finished_recruitments('${now}')`, 'service_role')
  for (const early of ['2026-01-02T00:00:00Z', '2026-03-31T00:00:00Z', '2026-03-31T14:59:59Z']) assert.deepEqual([erase(early), db.copy(app) !== '', talks(app)], ['0', true, '1'], early)
  assert.deepEqual([erase('2026-03-31T15:00:00Z'), db.copy(app), talks(app)], ['1', '', '0'])
  assert.equal(erase('2026-03-31T15:00:00Z'), '0')
  // 今の日付でも同じ。先の日時を渡しても、早くは消えない
  const [kept, due] = [finished(42, `${today} - 89`), finished(43, `${today} - 90`)]
  assert.equal(erase('2099-01-01T00:00:00Z'), '1')
  assert.deepEqual([db.copy(kept) !== '', talks(kept), db.copy(due), talks(due)], [true, '1', '', '0'])
})

test('片付け: 消すのは写しとやりとりだけ。募集の中身・応募の状態・社会貢献の記録は残り、もう書き込めない', { skip }, () => {
  const helped = finished(41, today), waiting = db.applied(JOB_B, P.次郎), left = finished(42, today, P.次郎), cancelled = finished(43, `${today} + 5`)
  db.settle(helped, true)
  db.leave(left, P.次郎, 'CONFIRMED')
  rpc(`cancel_recruitments(ARRAY['${id(43)}']::uuid[], 'ORGANIZATION')`)
  ok(`UPDATE recruitments SET apply_by = ${today} - 100, held_on = ${today} - 100 WHERE id <> '${OTHER_JOB}'`)
  const kept = () => [ok(`SELECT json_agg(to_jsonb(r) - 'erased_at' ORDER BY id) FROM recruitments r`), ok('SELECT json_agg(c ORDER BY id) FROM contributions c'),
    ok(`SELECT json_agg(json_build_array(id, user_id, status, cancelled_by, applied_at, decided_at, settled_at, updated_at, notice_due) ORDER BY id) FROM recruitment_applications`)]
  const start = kept()
  assert.equal(ok('SELECT erase_finished_recruitments()', 'service_role'), '5')
  assert.deepEqual(kept(), start)
  for (const app of [helped, waiting, left, cancelled]) assert.deepEqual([db.copy(app), talks(app)], ['', '0'])
  assert.equal(ok(`SELECT string_agg(id::text, ',') FROM recruitments WHERE erased_at IS NULL`), OTHER_JOB)
  assert.match(sql(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${helped}', '${P.花子}', 'PERSON', '文')`, 'service_role'), /CLOSED/)
})

test('片付け: 1 回の件数を超えた分と、途中で止まった分は、次の回が古い順に続ける', { skip }, () => {
  const apps = [finished(41, `${today} - 95`), finished(42, `${today} - 120`), finished(43, `${today} - 100`)]
  const left = () => apps.map(talks).join('')
  assert.equal(ok('SELECT erase_finished_recruitments(now(), 1)', 'service_role'), '1')
  assert.equal(left(), '101')
  // 途中で止まる: 確定していない分は、消えていない形に戻る
  assert.match(sql('BEGIN; SELECT erase_finished_recruitments(); SELECT 1 / 0; COMMIT', 'service_role'), /division by zero/)
  assert.deepEqual([left(), ok('SELECT count(*) FROM recruitments WHERE erased_at IS NOT NULL')], ['101', '1'])
  assert.equal(ok('SELECT erase_finished_recruitments(now(), 200)', 'service_role'), '2')
  assert.equal(left(), '000')
})

test('片付けと、送っている途中のやりとりが重なっても、やりとりは残らない', { skip }, async () => {
  const send = (app: string) => `INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${app}', '${P.管理者}', 'ORGANIZATION', '途中の文')`
  const first = finished(41, `${today} - 95`)
  assert.equal(await db.overlapping(send(first), 'SELECT erase_finished_recruitments()'), '1')
  assert.equal(talks(first), '0')
  const second = finished(42, `${today} - 95`)
  assert.match(await db.overlapping('SELECT erase_finished_recruitments()', send(second)), /CLOSED/)
  assert.equal(talks(second), '0')
})

test('やりとりの一覧: 自分の応募か、自分の団体の募集の分だけを、最後の 1 通ずつ新しい順に返す', { skip }, () => {
  const [a, b] = [confirmed(P.花子), confirmed(P.次郎, JOB)]
  const others = db.applied(OTHER_JOB, P.花子)
  db.decide(others, 'CONFIRM', OTHER_ORG)
  const send = (app: string, user: string, side: string, content: string, at: number) => ok(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content, created_at) VALUES ('${app}', '${user}', '${side}', '${content}', now() + interval '${at} minutes')`)
  send(a, P.花子, 'PERSON', '古い文', 1)
  send(a, P.管理者, 'ORGANIZATION', '花子への返事', 2)
  send(b, P.次郎, 'PERSON', 'あ'.repeat(300), 3)
  send(others, P.花子, 'PERSON', '別の団体へ', 4)
  const list = (user: string | null, org: string | null) => (rpc(`recruitment_last_messages(${user ? `'${user}'` : 'NULL'}, ${org ? `'${org}'` : 'NULL'})`) as unknown as { application_id: string; side: string; content: string }[]).map((m) => [m.application_id, m.side, m.content.slice(0, 10)])
  assert.deepEqual(list(P.花子, null), [[others, 'PERSON', '別の団体へ'], [a, 'ORGANIZATION', '花子への返事']])
  assert.deepEqual(list(null, ORG), [[b, 'PERSON', 'あ'.repeat(10)], [a, 'ORGANIZATION', '花子への返事']])
  assert.deepEqual([list(P.三郎, null), list(null, null)], [[], []])
  assert.equal((rpc(`recruitment_last_messages('${P.次郎}', NULL)`) as unknown as { content: string }[])[0].content.length, 200)
})

test('アプリの外の役割は、足した関数を呼べない。やりとりを読む DB の関数は、決まった物だけ', { skip }, () => {
  const app = confirmed()
  for (const role of ['anon', 'authenticated']) for (const call of [`settle_attendance('${app}', '${ORG}', '${P.管理者}', true)`, `revoke_help_record('${app}', '${P.運営}', 'x')`, `correct_absence('${app}', '${P.運営}', 'x')`, 'take_settle_reminders()', `recruitment_last_messages('${P.花子}', NULL)`, 'erase_finished_recruitments()'])
    assert.match(sql(`SELECT ${call}`, role), /permission denied/, `${role} ${call}`)
  assert.match(sql('SELECT recruitment_application_id FROM contributions', 'anon'), /permission denied|^$/)
  // 運営・集計・返事の催促・AI に渡す関数が、やりとりや写しを読み始めたら落ちる(プライバシーポリシー 第10条・第11条1項)
  const readers = (word: string) => ok(`SELECT string_agg(proname, ',' ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~ '${word}'`)
  assert.equal(readers('recruitment_messages'), 'end_applications_of_person,erase_finished_recruitments,recruitment_last_messages')
  assert.equal(readers('shared_name'), 'apply_to_recruitment,end_applications_of_person,erase_finished_recruitments,leave_recruitment')
})
