// 手伝いの募集と応募の、DB の決まり(migrations/v2_45)。移行をすべて流した使い捨ての Postgres で、本物の関数を動かす。実行: npm run test:units
//   1. 応募から決定までの状態の移り変わりと、断る理由
//   2. 同じ募集への操作が重なったとき(2 つの接続で同時に流す)
//   3. 権限
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { recruitmentDb, id, today, JOB, JOB_B, NAME, ORG, OTHER_ORG, OTHER_JOB, P } from './recruitmentFixture'

const db = recruitmentDb('recruitmentDb', 55446)
const { skip, ok, sql, rpc } = db
before(() => { if (!skip) { db.start(); db.migrate('v2_45_recruitments.sql') } })
after(() => { if (!skip) db.stop() })
beforeEach(() => { if (!skip) db.reset() })

test('写しに入るのは、本名と、本人が選んだ項目だけ。取り下げると写しが消え、同じ行で応募し直せる', { skip }, () => {
  const a = db.apply(JOB_B, P.花子)
  assert.deepEqual([a.status, a.repeated], ['APPLIED', false])
  const app = a.application_id as string
  assert.equal(db.copy(app), NAME.花子)
  // もう一度送っても、エラーにせず今の応募を返し、写しは変えない
  assert.deepEqual(db.apply(JOB_B, P.花子, [true, true, true], 'あとから'), { ...a, repeated: true })
  assert.equal(db.copy(app), NAME.花子)

  assert.deepEqual(db.leave(app, P.次郎, 'APPLIED'), { error: 'NOT_FOUND' })
  assert.deepEqual(db.leave(app, P.花子, 'APPLIED'), { ok: true, status: 'WITHDRAWN' })
  assert.deepEqual([db.state(app), db.copy(app)], ['WITHDRAWN', ''])
  assert.deepEqual(db.leave(app, P.花子, 'APPLIED'), { error: 'CHANGED', status: 'WITHDRAWN' })
  assert.equal(db.apply(JOB_B, P.花子, [true, true, true], '  車を出せます ').application_id, app)
  assert.equal(db.copy(app), `${NAME.花子}|{COMPANY:4,COMMUNITY:11}|JP|JP-13|true|車を出せます`)
  // 応募したあとに登録を変えても、写しは変わらない
  ok(`UPDATE supporter_profiles SET real_name = '変えた名前', region_code = 'JP-01' WHERE user_id = '${P.花子}'`)
  assert.match(db.copy(app), new RegExp(`^${NAME.花子}.*JP-13`))
})

test('応募できないとき', { skip }, () => {
  const cases: [string, string, string, string?][] = [
    ['利用を止められた人', `UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, 'NOT_ALLOWED'],
    ['18歳未満', `UPDATE users SET age_years = 17 WHERE id = '${P.花子}'`, 'NOT_ALLOWED'],
    ['支え手の登録が止まっている', `UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`, 'NOT_ALLOWED'],
    ['支え手の登録がない', '', 'NOT_ALLOWED', P.相談者],
    ['電話番号の確認がまだ', `UPDATE supporter_profiles SET phone_verified_at = NULL WHERE user_id = '${P.花子}'`, 'PHONE_REQUIRED'],
    ['所属する団体の募集', `INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${ORG}', '${P.花子}', 'MEMBER', 'ACTIVE')`, 'OWN_ORGANIZATION'],
    ['締め切った', `UPDATE recruitments SET status = 'CLOSED' WHERE id = '${JOB}'`, 'CLOSED'],
    ['締め切りの日を過ぎた', `UPDATE recruitments SET apply_by = ${today} - 1 WHERE id = '${JOB}'`, 'CLOSED'],
    ['中止した', `SELECT cancel_recruitments(ARRAY['${JOB}']::uuid[], 'ORGANIZATION')`, 'CLOSED'],
    ['団体が止められた', `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, 'CLOSED'],
  ]
  for (const [name, change, error, user = P.花子] of cases) {
    db.reset()
    if (change) ok(change)
    assert.deepEqual(db.apply(JOB, user), { error }, name)
  }
  db.reset()
  assert.deepEqual(db.apply(id(99), P.花子), { error: 'NOT_FOUND' })
  // 締め切りの日の当日は応募できる
  ok(`UPDATE recruitments SET apply_by = ${today} WHERE id = '${JOB}'`)
  assert.equal(db.decide(db.applied(JOB, P.花子), 'CONFIRM').ok, true)
  assert.deepEqual(db.apply(JOB, P.次郎), { error: 'FULL' })
  // 見送られた募集・参加を取り消した募集には、応募し直せない
  const declined = db.applied(JOB_B, P.花子)
  db.decide(declined, 'DECLINE')
  assert.deepEqual(db.apply(JOB_B, P.花子), { error: 'DECIDED' })
  const left = db.applied(JOB_B, P.次郎)
  db.decide(left, 'CONFIRM')
  assert.deepEqual(db.leave(left, P.次郎, 'CONFIRMED'), { ok: true, status: 'CANCELLED' })
  assert.deepEqual([db.apply(JOB_B, P.次郎), db.state(left)], [{ error: 'DECIDED' }, 'CANCELLED PERSON'])
})

test('参加を決める・見送る・取り消す。ほかの団体の応募には触れず、状態が変わっていたら今の状態を返す', { skip }, () => {
  const [a, b] = [db.applied(JOB, P.花子), db.applied(JOB, P.次郎)]
  assert.deepEqual(db.decide(a, 'CONFIRM', OTHER_ORG), { error: 'NOT_FOUND' })
  assert.deepEqual(db.decide(a, 'CANCEL'), { error: 'CHANGED', status: 'APPLIED' })
  assert.deepEqual(db.decide(a, 'なにか'), { error: 'CHANGED', status: 'APPLIED' })
  assert.deepEqual(db.decide(a, 'CONFIRM'), { ok: true, status: 'CONFIRMED' })
  assert.deepEqual(db.decide(a, 'CONFIRM'), { error: 'CHANGED', status: 'CONFIRMED' })
  assert.deepEqual(db.decide(b, 'CONFIRM'), { error: 'FULL' })
  // 取り消すと、席が空く
  assert.deepEqual(db.decide(a, 'CANCEL'), { ok: true, status: 'CANCELLED' })
  assert.equal(db.state(a), 'CANCELLED ORGANIZATION')
  assert.deepEqual(db.decide(b, 'CONFIRM'), { ok: true, status: 'CONFIRMED' })

  const c = db.applied(JOB_B, P.花子)
  // 応募したあとに、その団体のメンバーになった人は、参加を決められない
  ok(`INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${ORG}', '${P.花子}', 'MEMBER', 'ACTIVE')`)
  assert.deepEqual(db.decide(c, 'CONFIRM'), { error: 'OWN_ORGANIZATION' })
  ok(`UPDATE recruitments SET held_on = ${today} - 1, apply_by = ${today} - 2 WHERE id = '${JOB_B}'`)
  assert.deepEqual(db.decide(c, 'DECLINE'), { error: 'FINISHED' })
  // 返事のないまま終わった応募も、本人は取り下げて写しを消せる
  assert.equal(db.leave(c, P.花子, 'APPLIED').ok, true)
  assert.equal(db.copy(c), '')
})

test('応募した人がいる募集は、人数と締め切りだけ変えられる', { skip }, () => {
  const change = (c: object, org = ORG, job = JOB_B) => rpc(`change_recruitment('${job}', '${org}', '${JSON.stringify(c)}')`)
  assert.deepEqual(change({ title: 'ほかの団体から' }, OTHER_ORG), { error: 'NOT_FOUND' })
  assert.deepEqual(change({ title: '新しい題', payment: '交通費 1,000円まで', region_code: null, place: null, remote_ok: true, organization_id: OTHER_ORG, erased_at: '2026-01-01' }), { ok: true })
  // 渡していない列と、編集の対象でない列は変わらない
  assert.equal(ok(`SELECT concat_ws('|', title, payment, region_code, remote_ok, capacity, organization_id, erased_at) FROM recruitments WHERE id = '${JOB_B}'`), `新しい題|交通費 1,000円まで|t|3|${ORG}`)
  db.decide(db.applied(JOB_B, P.花子), 'CONFIRM')
  db.decide(db.applied(JOB_B, P.次郎), 'CONFIRM')
  assert.deepEqual(change({ title: '応募のあとの題', capacity: 5 }), { error: 'HAS_APPLICANTS' })
  assert.deepEqual(change({ capacity: 1 }), { error: 'BELOW_CONFIRMED' })
  // 変わらない値を一緒に送っても断らない(画面は、すべての欄を送る)
  assert.deepEqual(change({ title: '新しい題', starts_at: '10:00', capacity: 2 }), { ok: true })
  assert.deepEqual(change({ status: 'CLOSED' }), { ok: true })
  assert.equal(db.jobState(JOB_B), 'CLOSED')
  assert.deepEqual(change({ status: 'OPEN' }), { ok: true })
  rpc(`cancel_recruitments(ARRAY['${JOB_B}']::uuid[], 'ORGANIZATION')`)
  assert.deepEqual(change({ status: 'OPEN' }), { error: 'FINISHED' })
})

test('中止にすると、返事を待つ応募と決まった参加が取り消しになり、知らせは 1 回だけ取り出せる', { skip }, () => {
  const [a, b, c] = [db.applied(JOB_B, P.花子), db.applied(JOB_B, P.次郎), db.applied(JOB_B, P.三郎)]
  db.decide(a, 'CONFIRM')
  db.decide(b, 'DECLINE')
  assert.deepEqual(rpc(`cancel_recruitments(ARRAY['${JOB_B}']::uuid[], 'ADMIN')`), { ok: true, cancelled: [JOB_B] })
  assert.deepEqual([db.jobState(JOB_B), db.state(a), db.state(b), db.state(c)], ['CANCELLED ADMIN', 'CANCELLED SYSTEM PERSON', 'DECLINED', 'CANCELLED SYSTEM PERSON'])
  assert.deepEqual(rpc(`cancel_recruitments(ARRAY['${JOB_B}']::uuid[], 'ORGANIZATION')`), { ok: true, cancelled: [] })
  const taken = rpc('take_recruitment_notices(100)') as unknown as { user_id: string; due: string }[]
  assert.deepEqual(taken.map((n) => `${n.user_id} ${n.due}`).sort(), [`${P.花子} PERSON`, `${P.三郎} PERSON`])
  assert.deepEqual(rpc('take_recruitment_notices(100)'), [])
  // 手伝いの日が近い順に取り出す。過ぎた分は最後
  ok(`UPDATE recruitment_applications SET notice_due = 'PERSON'`)
  const days = [[JOB, 9], [JOB_B, -2], [OTHER_JOB, 3]] as const
  const waitingNotices = days.map(([job, n]) => { ok(`UPDATE recruitments SET status = 'OPEN', cancelled_by = NULL, apply_by = ${today} - 5, held_on = ${today} + ${n} WHERE id = '${job}'`); return `('${job}', '${P.相談者}', 'CANCELLED', 'SYSTEM', 'PERSON')` })
  ok(`DELETE FROM recruitment_applications; INSERT INTO recruitment_applications (recruitment_id, user_id, status, cancelled_by, notice_due) VALUES ${waitingNotices.join(', ')}`)
  const order = [1, 1, 1].map((n) => (rpc(`take_recruitment_notices(${n})`) as unknown as { recruitment_id: string }[])[0].recruitment_id)
  assert.deepEqual(order, [OTHER_JOB, JOB, JOB_B])
  // 手伝いの日が過ぎた募集は、中止にできない
  ok(`UPDATE recruitments SET held_on = ${today} - 1, apply_by = ${today} - 1 WHERE id = '${JOB}'`)
  assert.deepEqual(rpc(`cancel_recruitments(ARRAY['${JOB}']::uuid[], 'ORGANIZATION')`), { ok: true, cancelled: [] })
})

test('一覧に出すのは、募集中の物だけ。日にちが近い順', { skip }, () => {
  const find = (region: string | null, offset = 0, limit = 20) => rpc(`find_open_recruitments(${region !== null ? `'${region}'` : 'NULL'}, ${offset}, ${limit})`)
  ok(`UPDATE recruitments SET held_on = held_on - 1 WHERE id = '${OTHER_JOB}'; UPDATE recruitments SET region_code = 'JP-14' WHERE id = '${JOB}'`)
  assert.deepEqual(find(null), { total: 3, ids: [OTHER_JOB, JOB, JOB_B] })
  assert.deepEqual(find(null, 1, 1), { total: 3, ids: [JOB] })
  assert.deepEqual(find('JP-14'), { total: 1, ids: [JOB] })
  assert.deepEqual(find(''), { total: 0, ids: [] })
  db.decide(db.applied(JOB, P.花子), 'CONFIRM')
  ok(`UPDATE recruitments SET apply_by = ${today} - 1 WHERE id = '${JOB_B}'; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${OTHER_ORG}'`)
  assert.deepEqual(find(null), { total: 0, ids: [] })
  assert.deepEqual(db.counts(), { [JOB]: { CONFIRMED: 1 } })
})

test('最後の 1 枠に 2 人を同時に決めても、決まるのは 1 人', { skip }, async () => {
  const [a, b] = [db.applied(JOB, P.花子), db.applied(JOB, P.次郎)]
  const confirm = (app: string) => `SELECT decide_application('${app}', '${ORG}', '${P.管理者}', 'CONFIRM')`
  assert.match(await db.overlapping(confirm(a), confirm(b)), /FULL/)
  assert.deepEqual([db.state(a), db.state(b)], ['CONFIRMED', 'APPLIED'])
})

test('撤回・退会・団体の停止・中止・人数の変更と、決定・応募が重なっても、先に済んだほうに合わせる', { skip }, async () => {
  const confirm = (app: string) => `SELECT decide_application('${app}', '${ORG}', '${P.管理者}', 'CONFIRM')`
  const withdraw = `SELECT withdraw_person('${P.花子}')`
  const stopOrg = `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`
  const apply = `SELECT apply_to_recruitment('${JOB_B}', '${P.次郎}', false, false, false, NULL)`
  type Case = [string, (app: string) => [string, string], RegExp, string]
  const cases: Case[] = [
    ['撤回が先', (a) => [`SELECT leave_recruitment('${a}', '${P.花子}', 'APPLIED')`, confirm(a)], /CHANGED.*WITHDRAWN/, 'WITHDRAWN'],
    ['決定が先、撤回があと', (a) => [confirm(a), `SELECT leave_recruitment('${a}', '${P.花子}', 'APPLIED')`], /CHANGED.*CONFIRMED/, 'CONFIRMED'],
    ['退会が先', (a) => [withdraw, confirm(a)], /CHANGED.*CANCELLED/, 'CANCELLED SYSTEM'],
    ['決定が先、退会があと', (a) => [confirm(a), withdraw], /"ok": true/, 'CANCELLED SYSTEM ORGANIZATION'],
    ['団体の停止が先', (a) => [stopOrg, confirm(a)], /NOT_LISTED|FINISHED/, 'CANCELLED SYSTEM PERSON'],
    ['決定が先、団体の停止があと', (a) => [confirm(a), stopOrg], /^$/, 'CANCELLED SYSTEM PERSON'],
    ['中止が先', (a) => [`SELECT cancel_recruitments(ARRAY['${JOB_B}']::uuid[], 'ORGANIZATION')`, confirm(a)], /FINISHED/, 'CANCELLED ORGANIZATION PERSON'],
    ['同じ人が 2 回同時に応募', () => [`SELECT apply_to_recruitment('${JOB_B}', '${P.次郎}', true, true, true, NULL)`, apply], /"repeated": true/, 'APPLIED'],
    ['団体の停止が先、応募があと', () => [stopOrg, apply], /CLOSED/, 'CANCELLED SYSTEM PERSON'],
    ['利用停止が先、応募があと', () => [`UPDATE users SET is_suspended = true WHERE id = '${P.次郎}'`, apply], /NOT_ALLOWED/, 'APPLIED'],
  ]
  for (const [name, pair, answer, state] of cases) {
    db.reset()
    const app = db.applied(JOB_B, P.花子)
    const [first, second] = pair(app)
    assert.match(await db.overlapping(first, second), answer, name)
    assert.equal(db.state(app), state, name)
  }
  // 応募が先、利用停止があと: 停止の側が取り消す
  db.reset()
  await db.overlapping(apply, `UPDATE users SET is_suspended = true WHERE id = '${P.次郎}'`)
  assert.equal(ok(`SELECT status FROM recruitment_applications WHERE user_id = '${P.次郎}'`), 'CANCELLED')

  // 人数を減らす変更と決定。どちらが先でも、決定した人数が人数を超えない
  for (const confirmFirst of [true, false]) {
    db.reset()
    db.decide(db.applied(JOB_B, P.花子), 'CONFIRM')
    const second = db.applied(JOB_B, P.次郎)
    const fewer = `SELECT change_recruitment('${JOB_B}', '${ORG}', '{"capacity": 1}')`
    const out = confirmFirst ? await db.overlapping(confirm(second), fewer) : await db.overlapping(fewer, confirm(second))
    assert.match(out, confirmFirst ? /BELOW_CONFIRMED/ : /FULL/)
    assert.equal(ok(`SELECT taken_places(id) <= capacity FROM recruitments WHERE id = '${JOB_B}'`), 't')
  }

  // 団体の停止と、募集を出す操作
  db.reset()
  const post = `INSERT INTO recruitments (id, organization_id, title, body, date_kind, held_on, capacity, apply_by, remote_ok, insurance) VALUES ('${id(39)}', '${ORG}', '題', '内容', 'UNTIL', ${today} + 5, 1, ${today} + 5, true, 'NONE')`
  assert.match(await db.overlapping(stopOrg, post), /NOT_LISTED/)
  ok(`UPDATE organizations SET vetting_status = 'APPROVED' WHERE id = '${ORG}'`)
  assert.equal(await db.overlapping(post, stopOrg), '')
  assert.equal(db.jobState(id(39)), 'CANCELLED SYSTEM')
})

test('表の制約: 値の範囲・日にちと時間・場所・締め切り', { skip }, () => {
  const refused: [Record<string, string>, RegExp][] = [
    [{ title: "''" }, /title/], [{ title: `'${'あ'.repeat(61)}'` }, /title/], [{ body: `'${'あ'.repeat(1001)}'` }, /body/], [{ capacity: '0' }, /capacity/], [{ capacity: '101' }, /capacity/],
    [{ starts_at: 'NULL' }, /recruitments_time/], [{ ends_at: "'09:00'" }, /recruitments_time/], [{ date_kind: "'UNTIL'" }, /recruitments_time/], [{ apply_by: `${today} + 11` }, /recruitments_apply_by/],
    [{ place: 'NULL' }, /recruitments_place/], [{ region_code: 'NULL' }, /recruitments_place/], [{ region_code: "'US-CA'" }, /region_code/], [{ insurance: "'そのほか'" }, /insurance/], [{ status: "'CANCELLED'" }, /recruitments_cancelled_by/],
    [{ organization_id: `'${id(23)}'` }, /NOT_LISTED/],
  ]
  for (const [columns, error] of refused) assert.throws(() => db.job(id(40), columns), error, JSON.stringify(columns))
  db.job(id(40), { date_kind: "'UNTIL'", starts_at: 'NULL', ends_at: 'NULL', remote_ok: 'true', region_code: 'NULL', place: 'NULL' })
})

test('アプリの外の役割は何も読めず、アプリも応募を直に書けない。やりとりは参加が決まった応募にだけ足せる', { skip }, () => {
  const app = db.applied(JOB_B, P.花子)
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['recruitments', 'recruitment_applications', 'recruitment_messages']) assert.match(sql(`SELECT * FROM ${table}`, role), /permission denied/, `${role} ${table}`)
    for (const call of [`apply_to_recruitment('${JOB}', '${P.次郎}', false, false, false, NULL)`, `leave_recruitment('${app}', '${P.花子}', 'APPLIED')`, `decide_application('${app}', '${ORG}', '${P.管理者}', 'CONFIRM')`, `change_recruitment('${JOB}', '${ORG}', '{}')`,
      `cancel_recruitments(ARRAY['${JOB}']::uuid[], 'ADMIN')`, 'take_recruitment_notices(1)', `recruitment_counts(ARRAY['${JOB}']::uuid[])`, 'find_open_recruitments(NULL, 0, 20)']) assert.match(sql(`SELECT ${call}`, role), /permission denied/, `${role} ${call}`)
  }
  const s = 'service_role'
  for (const write of [`UPDATE recruitment_applications SET status = 'CONFIRMED'`, 'DELETE FROM recruitment_applications', `INSERT INTO recruitment_applications (recruitment_id, user_id, status) VALUES ('${JOB}', '${P.次郎}', 'APPLIED')`,
    `UPDATE recruitments SET status = 'OPEN'`, 'DELETE FROM recruitments', 'DELETE FROM recruitment_messages', `UPDATE recruitment_messages SET content = 'x'`]) assert.match(sql(write, s), /permission denied/, write)
  assert.match(sql(`SELECT cancel_open_applications('${P.花子}', true)`, s), /permission denied/)

  const send = (user: string, side: string) => sql(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${app}', '${user}', '${side}', '文')`, s)
  assert.match(send(P.花子, 'PERSON'), /CLOSED/)
  db.decide(app, 'CONFIRM')
  assert.deepEqual([send(P.花子, 'PERSON'), send(P.管理者, 'ORGANIZATION')], ['', ''])
  db.leave(app, P.花子, 'CONFIRMED')
  assert.match(send(P.管理者, 'ORGANIZATION'), /CLOSED/)  // 参加した(確定した)応募にはやりとりを足せるが、本人が退会したあとは、団体も足せない
  const past = db.applied(JOB_B, P.次郎)
  ok(`UPDATE recruitment_applications SET status = 'ATTENDED' WHERE id = '${past}'`)
  const reply = () => sql(`INSERT INTO recruitment_messages (application_id, sender_user_id, side, content) VALUES ('${past}', '${P.管理者}', 'ORGANIZATION', '文')`, s)
  assert.equal(reply(), '')
  assert.match(ok(`SELECT withdraw_person('${P.次郎}')`, s), /"ok": true/)
  assert.deepEqual([db.state(past), ok(`SELECT count(*) FROM recruitment_messages WHERE application_id = '${past}'`)], ['ATTENDED', '0'])
  assert.match(reply(), /CLOSED/)
})
