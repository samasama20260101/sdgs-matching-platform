// コーディネーターの契約の終わり(migrations/v2_51): お試しの決まり・理由つきの終了・違反のときの停止・引き継ぎコードの再発行・90 日前のメール。実行: npm run test:units
// 移行をすべて流した DB に、アプリと同じ service_role で、本物の API をつないで確かめる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { recruitmentDb, id, today, COORDINATOR, ORG, OTHER_ORG, P } from './recruitmentFixture'
import { supportStanding, upcomingStart } from '../../src/lib/domain/coordinator'
import { mailFailure } from '../../src/lib/domain/bulkMail'

const db = recruitmentDb('contractEndDb', 55461)
const { skip, ok } = db
const STAFF = P.契約だけの団体の人
// 代理の相談(受付中)・代理の相談(支援中。支えるのは ORG)・コーディネーターが主担当の相談・コーディネーター自身の代理の相談を自分で支えている分
const PROXY = id(301), PROXY_MATCHED = id(302), LED = id(303)
let me: string = STAFF
let mfa = true
let failWith: unknown = null
let deployEnv: 'production' | 'staging' = 'production'
let mails: { to: string; subject: string; text: string }[] = []
let members: string[] = []
let escalated: string[] = []
let ops: unknown[] = []
let mailFails = false
const mailer = {
  origin: 'https://app.example',
  deliver: async (to: string, mail: { subject: string; text: string }) => { if (failWith) return mailFailure(failWith); mails.push({ to, ...mail }); return 'SENT' },
  send: async (to: string, mail: { subject: string; text: string }) => { mails.push({ to, ...mail }); return true },
}
const json = (query: string) => JSON.parse(ok(`SELECT coalesce(json_agg(q), '[]') FROM (${query}) q`)) as Record<string, string | null>[]
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn({ ...db, args: () => db.args('service_role') }) },
  '@/lib/api/auth': {
    requireAdmin: async () => ({ appUser: { id: P.運営 } }),
    requireActiveAppUser: async () => ({ appUser: { id: me }, aal: mfa ? 'aal2' : 'aal1', consents: { supporter: true } }),
  },
  // PostgREST の埋め込みは使えないので、所属は SQL で読む。使えるかの決まり(supportStanding)は本物
  '@/lib/faces': {
    canSupportNow: async () => true,
    loadFaces: async (userId: string) => {
      const orgs = json(`SELECT g.id, g.vetting_status, g.application->>'purpose' AS purpose FROM organization_memberships m JOIN organizations g ON g.id = m.organization_id WHERE m.user_id = '${userId}' AND m.status = 'ACTIVE' AND g.status = 'ACTIVE'`)
      return { individual: null, organizations: orgs.map((g) => {
        const contracts = json(`SELECT status, starts_on, ends_on, end_reason, (closed_at AT TIME ZONE 'Asia/Tokyo')::date AS closed_on FROM coordinator_contracts WHERE organization_id = '${g.id}'`).map((c) => ({ status: c.status!, startsOn: c.starts_on, endsOn: c.ends_on, endReason: c.end_reason, closedOn: c.closed_on }))
        const day = ok(`SELECT ${today}`)
        return { organizationId: g.id, supporter: g.purpose !== 'CONSULT', ...supportStanding(g.vetting_status!, contracts, day), contractStartsOn: upcomingStart(contracts, day) }
      }) }
    },
  },
  '@/lib/server/mfaPolicy': { requireMfaForSensitive: () => true },
  '@/lib/server/unmatchedCases': { escalateSoon: async (ids: string[]) => { escalated.push(...ids) } },
  '@/lib/server/recruitmentNotices': { sendRecruitmentNoticesSoon: async () => undefined },
  '@/lib/server/opsNotify': { notifyOps: async (event: unknown) => { ops.push(event) } },
  '@/lib/server/leadNotices': { sendLeadNoticesSoon: async () => undefined },
  '@/lib/server/notifyUser': {
    openMailer: async () => mailer,
    mayReceiveBulkMail: (to: string) => deployEnv === 'production' || to === 'test@example.com',
    consulteeUserIds: async (caseId: string) => json(`SELECT owner_user_id, assignee_user_id FROM cases WHERE id = '${caseId}'`).flatMap((c) => [c.owner_user_id, c.assignee_user_id]).filter(Boolean),
    notifyUsers: async (userIds: string[], kind: string, _path?: string, onFail?: () => void) => { if (mailFails) onFail?.(); members.push(...userIds.map((u) => `${kind} ${u}`)); return [] },
  },
})

before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })
beforeEach(async () => {
  if (skip) return
  await runAfter()
  db.people()
  ok(`TRUNCATE cases, rate_limit_hits CASCADE; DELETE FROM coordinator_contracts;
    UPDATE organizations SET contact_email = 'office@example.com' WHERE id = '${COORDINATOR}';
    INSERT INTO cases (id, title, description_free, owner_user_id, assignee_user_id, proxy_organization_id, status, display_id, subject_type) VALUES
      ('${PROXY}', '題', '本文', NULL, '${STAFF}', '${COORDINATOR}', 'OPEN', 'C-1', 'PERSON'), ('${PROXY_MATCHED}', '題', '本文', NULL, '${STAFF}', '${COORDINATOR}', 'MATCHED', 'C-2', 'PERSON'),
      ('${LED}', '題', '本文', '${P.相談者}', '${P.相談者}', NULL, 'MATCHED', 'C-3', 'PERSON');
    INSERT INTO offers (case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES
      ('${PROXY_MATCHED}', 'ORGANIZATION', '${P.管理者}', '${ORG}', '${P.管理者}', '手伝います', 'ACCEPTED', 1, now()),
      ('${LED}', 'ORGANIZATION', '${STAFF}', '${COORDINATOR}', '${STAFF}', '手伝います', 'ACCEPTED', 1, now()), ('${LED}', 'ORGANIZATION', '${P.管理者}', '${ORG}', '${P.管理者}', '手伝います', 'ACCEPTED', 2, now() + interval '1 hour')`)
  me = STAFF
  mfa = true
  failWith = null
  deployEnv = 'production'
  mails = []
  members = []
  escalated = []
  ops = []
  mailFails = false
})

const CONTRACT = id(311), NEXT = id(312)
function contract(o: { id?: string; org?: string; plan?: string; status?: string; from?: string; to?: string; email?: string } = {}) {
  return `INSERT INTO coordinator_contracts (id, organization_id, plan, status, starts_on, ends_on, contact_department, contact_name, contact_email) VALUES ('${o.id ?? CONTRACT}', '${o.org ?? COORDINATOR}', '${o.plan ?? 'ANNUAL'}', '${o.status ?? 'ACTIVE'}', ${o.from ?? `${today} - 100`}, ${o.to ?? `${today} + 100`}, '福祉課', '見本', '${o.email ?? 'window@example.com'}')`
}
const end = (reason?: string, contractId = CONTRACT) => callApi('admin/coordinators/[id]', 'PATCH', { params: { id: contractId }, json: { action: 'END', reason } })
const patch = (json: Record<string, unknown>, contractId = CONTRACT) => callApi('admin/coordinators/[id]', 'PATCH', { params: { id: contractId }, json })
const row = (contractId = CONTRACT) => ok(`SELECT concat_ws(' ', status, end_reason, ends_on - ${today}) FROM coordinator_contracts WHERE id = '${contractId}'`)
const vetting = () => ok(`SELECT vetting_status FROM organizations WHERE id = '${COORDINATOR}'`)
async function access(caseId: string): Promise<string> {
  const { resolveCaseAccess } = (await import(join(process.cwd(), 'src/lib/server/caseAccess.ts'))) as typeof import('../../src/lib/server/caseAccess')
  const a = await resolveCaseAccess({ appUser: { id: me }, aal: mfa ? 'aal2' : 'aal1', consents: { supporter: true } }, caseId)
  return a === null ? 'なし' : a.role === 'BLOCKED' ? a.reason : a.role === 'CONSULTEE' ? `相談する側${a.viaProxy ? '(代理)' : ''}` : '支える側'
}
const day = (shift: number) => ok(`SELECT ${today} + ${shift}`)

test('お試しは 1 つの団体に 1 件・6 か月まで。見送った申し込みと、本契約は数えない', { skip }, () => {
  ok(contract({ plan: 'TRIAL', status: 'DECLINED', from: 'NULL', to: 'NULL', id: id(320) }))
  ok(contract({ plan: 'TRIAL', status: 'ENDED', from: "'2026-08-31'", to: "'2027-02-28'" }), 'service_role')
  assert.match(db.sql(contract({ plan: 'TRIAL', status: 'REQUESTED', from: 'NULL', to: 'NULL', id: NEXT }), 'service_role'), /23505|idx_coordinator_contracts_one_trial/)
  ok(contract({ status: 'REQUESTED', from: 'NULL', to: 'NULL', id: NEXT }), 'service_role')
  assert.match(db.sql(contract({ org: ORG, plan: 'TRIAL', from: "'2027-01-08'", to: "'2027-07-09'", id: id(313) })), /coordinator_contracts_trial_length/)
  ok(contract({ org: ORG, from: "'2027-01-08'", to: "'2028-01-07'", id: id(313) }))
})

test('合わない行がある DB に流しても止まらず、直して流し直すと、お試しの決まりが付く', { skip }, () => {
  const rules = () => ok("SELECT (SELECT count(*) FROM pg_indexes WHERE indexname = 'idx_coordinator_contracts_one_trial') || ' ' || (SELECT count(*) FROM pg_constraint WHERE conname = 'coordinator_contracts_trial_length')")
  ok('DROP INDEX idx_coordinator_contracts_one_trial; ALTER TABLE coordinator_contracts DROP CONSTRAINT coordinator_contracts_trial_length')
  ok(contract({ plan: 'TRIAL', status: 'ENDED', from: "'2026-01-01'", to: "'2026-12-31'" }))
  ok(contract({ plan: 'TRIAL', from: "'2027-01-01'", to: "'2027-02-01'", id: NEXT }))
  db.migrate('v2_51_contract_end.sql')
  assert.equal(rules(), '0 0')
  // 前からある行は、これまでどおり終えられる
  assert.equal(ok(`SELECT end_coordinator_contract('${NEXT}', 'CONVENIENCE', '${P.運営}')`, 'service_role'), '{"ended": true, "stopped": [], "waiting": []}')
  ok(`UPDATE coordinator_contracts SET plan = 'ANNUAL' WHERE id = '${CONTRACT}'`)
  for (let n = 0; n < 2; n += 1) db.migrate('v2_51_contract_end.sql')
  assert.equal(rules(), '1 1')
})

test('満了・都合で終えると、終了日が今日になるだけで、代理の相談と支援中の相談は続けて開ける', { skip }, async () => {
  for (const reason of ['EXPIRED', 'CONVENIENCE']) {
    ok(`DELETE FROM coordinator_contracts; ${contract()}; ${contract({ id: NEXT, from: `${today} + 101`, to: `${today} + 400` })}`)
    assert.equal((await end(reason)).status, 200)
    await runAfter()
    assert.deepEqual([row(), row(NEXT), vetting()], [`ENDED ${reason} 0`, 'ACTIVE 400', 'NOT_APPLIED'])
    assert.deepEqual([await access(PROXY), await access(PROXY_MATCHED), await access(LED)], ['相談する側(代理)', '相談する側(代理)', '支える側'])
    ok(`UPDATE cases SET is_sensitive = true WHERE id = '${PROXY}'`)
    mfa = false
    assert.equal(await access(PROXY), 'MFA')
    mfa = true
    ok(`UPDATE cases SET is_sensitive = false`)
    assert.deepEqual(members, [])
    // 終わっているので、もう一度は終えられない
    assert.deepEqual((await end(reason)).body.code, 'WRONG_STATE')
  }
})

const offer = (caseId: string, org: string, by: string, order: number | null, status = 'ACCEPTED') => ok(`INSERT INTO offers (case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at)
  VALUES ('${caseId}', 'ORGANIZATION', '${by}', '${org}', '${by}', 'x', '${status}', ${order}, ${order === null ? 'NULL' : 'now()'})`)
const ALONE = id(330)
const aloneCase = () => {
  ok(`INSERT INTO cases (id, title, description_free, owner_user_id, assignee_user_id, status, display_id, subject_type, escalated_at) VALUES ('${ALONE}', '題', '本文', '${P.相談者}', '${P.相談者}', 'MATCHED', 'C-9', 'PERSON', now())`)
  offer(ALONE, COORDINATOR, STAFF, 1)
}
const offersOf = (caseId: string) => ok(`SELECT string_agg(right(supporter_organization_id::text, 3) || ' ' || status || ' ' || coalesce(accepted_order::text, '-'), ',' ORDER BY supporter_organization_id = '${COORDINATOR}' DESC, id) FROM offers WHERE case_id = '${caseId}'`)
const systemOf = (caseId: string) => ok(`SELECT string_agg(sender_user_id || content, ',') FROM messages WHERE message_type = 'SYSTEM' AND case_id = '${caseId}'`)
const told = (key: string) => `${P.運営}{"key": "${key}", "params": {"name": "見本市役所"}}`

test('違反で解除すると、停止・始まっていない契約の終了と一緒に、支援中の相談の支援も終わる。支え手が残る相談は引き継がれ、残らない相談は受付中に戻る', { skip }, async () => {
  ok(`${contract()}; ${contract({ id: NEXT, from: `${today} + 101`, to: `${today} + 400` })}; UPDATE cases SET supporter_resolved_at = now() WHERE id = '${LED}'`)
  aloneCase()
  // 自分の代理の相談を自分で支えている分は、メールを送っても読む人がいない
  offer(PROXY_MATCHED, COORDINATOR, STAFF, 2)
  // 解決した相談の記録には触らない
  ok(`UPDATE cases SET status = 'RESOLVED' WHERE id = '${PROXY}'`)
  offer(PROXY, COORDINATOR, STAFF, 1)
  assert.equal((await end('VIOLATION')).status, 200)
  const starts = (contractId: string) => ok(`SELECT starts_on - ${today} FROM coordinator_contracts WHERE id = '${contractId}'`)
  assert.deepEqual([row(), row(NEXT), starts(CONTRACT), starts(NEXT), vetting()], ['ENDED VIOLATION 0', 'ENDED VIOLATION 0', '-100', '0', 'SUSPENDED'])
  const [own, heir] = [COORDINATOR.slice(-3), ORG.slice(-3)]
  assert.deepEqual([offersOf(LED), offersOf(ALONE), offersOf(PROXY_MATCHED), offersOf(PROXY)], [`${own} WITHDRAWN 1,${heir} ACCEPTED 1`, `${own} WITHDRAWN 1`, `${own} WITHDRAWN 2,${heir} ACCEPTED 1`, `${own} ACCEPTED 1`])
  assert.equal(ok("SELECT string_agg(display_id || ' ' || status || CASE WHEN supporter_resolved_at IS NULL THEN '' ELSE ' 報告あり' END || CASE WHEN escalated_at IS NULL THEN '' ELSE ' 知らせ済み' END, ',' ORDER BY display_id) FROM cases"), 'C-1 RESOLVED,C-2 MATCHED,C-3 MATCHED,C-9 OPEN')
  assert.equal(ok(`SELECT bool_and(withdrawn_by_user_id = '${P.運営}' AND withdrawn_at IS NOT NULL) FROM offers WHERE status = 'WITHDRAWN'`), 't')
  assert.equal(ok(`SELECT lead_handed_at IS NOT NULL FROM offers WHERE case_id = '${LED}' AND accepted_order = 1 AND status = 'ACCEPTED'`), 't')
  assert.deepEqual([await access(PROXY), await access(PROXY_MATCHED), await access(LED), await access(ALONE)], ['なし', 'なし', 'なし', 'なし'])
  await runAfter()
  assert.deepEqual([systemOf(LED), systemOf(ALONE), systemOf(PROXY)], [told('supporterStopped'), told('supporterStoppedAlone'), ''])
  assert.deepEqual([members.sort(), ops], [Array(4).fill(`SUPPORTER_STOPPED ${P.相談者}`), []])
  assert.deepEqual(escalated.sort(), [PROXY_MATCHED, LED, ALONE].sort())
  // 停止だけを解いても、違反で解除した契約の続きは認めない
  ok(`UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'`)
  assert.deepEqual([await access(PROXY_MATCHED), await access(LED)], ['なし', 'なし'])
  assert.equal(ok(`SELECT metadata->>'reason' FROM audit_logs WHERE action = 'admin.coordinator_contract'`), 'VIOLATION')
})

test('受付中に戻った相談の画面に、支えていた団体が続けられなくなったことが出る。新しい支え手を選んだあとは出ない', { skip }, async () => {
  ok(contract())
  aloneCase()
  await end('VIOLATION')
  const { buildConsulteeView } = (await import(join(process.cwd(), 'src/lib/server/consulteeView.ts'))) as typeof import('../../src/lib/server/consulteeView')
  const view = async (caseId: string) => {
    const [c] = json(`SELECT * FROM cases WHERE id = '${caseId}'`)
    const v = await buildConsulteeView(c as unknown as Parameters<typeof buildConsulteeView>[0])
    return [v.status, v.offers.map((o) => o.status), v.stoppedSupporter]
  }
  assert.deepEqual([await view(ALONE), await view(LED), await view(PROXY)], [['OPEN', [], '見本市役所'], ['MATCHED', ['ACCEPTED'], null], ['OPEN', [], null]])
  offer(ALONE, ORG, P.管理者, null, 'PENDING')
  assert.equal(ok(`SELECT accept_sos_offer(id, '${P.相談者}', 3)->>'ok' FROM offers WHERE case_id = '${ALONE}' AND status = 'PENDING'`), 'true')
  assert.deepEqual(await view(ALONE), ['MATCHED', ['ACCEPTED'], null])
})

test('違反で解除すると、待っている申し出と招待も一緒に取り下げる。申し出がなくなった相談は、運営に知らせ直す', { skip }, async () => {
  ok(contract())
  offer(PROXY, COORDINATOR, STAFF, null, 'PENDING')
  offer(PROXY_MATCHED, COORDINATOR, STAFF, null, 'INVITED')
  ok(`UPDATE cases SET escalated_at = now() WHERE id = '${PROXY}'`)
  // 取り下げは、契約を終えるのと同じ DB の処理の中で済んでいる
  assert.deepEqual(JSON.parse(ok(`SELECT end_coordinator_contract('${CONTRACT}', 'VIOLATION', '${P.運営}')->'waiting'`)).sort(), [PROXY, PROXY_MATCHED].sort())
  assert.equal(ok("SELECT count(*) FROM offers WHERE status IN ('PENDING', 'INVITED')"), '0')
  assert.equal(ok(`SELECT escalated_at IS NULL FROM cases WHERE id = '${PROXY}'`), 't')
  ok(`${'TRUNCATE offers CASCADE; DELETE FROM coordinator_contracts'}; UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'; ${contract()}`)
  offer(PROXY, COORDINATOR, STAFF, null, 'PENDING')
  assert.equal((await end('VIOLATION')).status, 200)
  await runAfter()
  assert.deepEqual(escalated, [PROXY])
})

test('違反の解除と、相談者がその団体の申し出を選ぶのが重なっても、止まった団体だけの「支援中」は残らない', { skip }, async () => {
  const accept = `SELECT accept_sos_offer(id, '${P.相談者}', 3) FROM offers WHERE case_id = '${ALONE}'`
  const violate = `SELECT end_coordinator_contract('${CONTRACT}', 'VIOLATION', '${P.運営}')`
  const inBackground = (text: string) => new Promise<number | null>((done) => {
    const child = spawn(db.psql, [...db.args(), '-c', text], { stdio: 'ignore' })
    child.on('exit', done)
  })
  const state = () => ok(`SELECT c.status || ' ' || o.status FROM cases c JOIN offers o ON o.case_id = c.id WHERE c.id = '${ALONE}'`)
  for (const [first, second] of [[violate, accept], [accept, violate]]) {
    ok(`DELETE FROM coordinator_contracts; UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'; DELETE FROM messages WHERE case_id = '${ALONE}'; DELETE FROM offers WHERE case_id = '${ALONE}'; DELETE FROM cases WHERE id = '${ALONE}'; ${contract()}`)
    ok(`INSERT INTO cases (id, title, description_free, owner_user_id, assignee_user_id, status, display_id, subject_type) VALUES ('${ALONE}', '題', '本文', '${P.相談者}', '${P.相談者}', 'OPEN', 'C-9', 'PERSON')`)
    offer(ALONE, COORDINATOR, STAFF, null, 'PENDING')
    // 先の側を終える前に、あとの側を始める
    const done = inBackground(`BEGIN; ${first}; SELECT pg_sleep(0.6); COMMIT`)
    for (let n = 0; n < 200 && ok("SELECT count(*) FROM pg_stat_activity WHERE wait_event = 'PgSleep'") === '0'; n += 1) await new Promise((r) => setTimeout(r, 10))
    ok(second)
    assert.equal(await done, 0)
    assert.deepEqual([state(), vetting()], ['OPEN WITHDRAWN', 'SUSPENDED'], first)
  }
})

test('残った支え手が、停止中でだれも相談を開けないときは、「続けて支援します」とは書かず、運営に問い合わせてもらう', { skip }, async () => {
  ok(`${contract()}; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`)
  assert.equal((await end('VIOLATION')).status, 200)
  await runAfter()
  assert.equal(systemOf(LED), told('supporterStoppedNoneActive'))
  assert.equal(ok(`SELECT status FROM cases WHERE id = '${LED}'`), 'MATCHED')
})

test('始まる前に都合・満了で終えた契約では、支援中の相談も、代理の相談も開けない。違反のあとに停止だけを解いた団体も同じ', { skip }, async () => {
  for (const reason of ['EXPIRED', 'CONVENIENCE']) {
    for (const before of ['', `${contract({ to: `${today} - 50` })}; UPDATE coordinator_contracts SET status = 'ENDED', end_reason = 'VIOLATION', closed_at = now() - interval '50 days';`]) {
      ok(`DELETE FROM coordinator_contracts; ${before} ${contract({ id: NEXT, from: `${today} + 30`, to: `${today} + 400` })}`)
      assert.equal((await end(reason, NEXT)).status, 200)
      assert.equal(row(NEXT), `ENDED ${reason} 30`)
      const states = ((await callApi('admin/coordinators', 'GET')).body.contracts as { id: string; state: string }[]).filter((c) => c.id === NEXT)
      assert.deepEqual(states.map((c) => c.state), ['OVER'])
      // 始まるはずだった日が来ても、同じ
      for (const shift of [0, 40]) {
        ok(`UPDATE coordinator_contracts SET starts_on = starts_on - ${shift}, ends_on = ends_on - ${shift}, closed_at = closed_at - interval '${shift} days' WHERE id = '${NEXT}'`)
        assert.deepEqual([await access(PROXY), await access(LED)], ['なし', 'なし'], `${reason} ${shift}`)
        assert.equal(ok(`SELECT offer_is_active(o) FROM offers o WHERE case_id = '${LED}' AND supporter_organization_id = '${COORDINATOR}'`), 'f')
      }
    }
  }
})

test('違反の解除が途中で失敗したら、契約も、停止も、支援中の相談も、元のまま', { skip }, async () => {
  ok(contract())
  aloneCase()
  for (const [table, event] of [['messages', 'INSERT'], ['organizations', 'UPDATE'], ['coordinator_contracts', 'UPDATE']]) {
    ok(`CREATE FUNCTION fail_temp() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'stop here'; END $f$; CREATE TRIGGER fail_temp BEFORE ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION fail_temp()`)
    assert.equal((await end('VIOLATION')).status, 500, table)
    ok('DROP FUNCTION fail_temp CASCADE')
    assert.deepEqual([row(), vetting(), offersOf(ALONE), ok(`SELECT status FROM cases WHERE id = '${ALONE}'`), systemOf(ALONE)], ['ACTIVE 100', 'NOT_APPLIED', `${COORDINATOR.slice(-3)} ACCEPTED 1`, 'MATCHED', ''], table)
  }
  await runAfter()
  assert.deepEqual([members, escalated], [[], []])
})

test('相談者にメールを送れなかった相談は、番号を運営に知らせる', { skip }, async () => {
  ok(contract())
  aloneCase()
  mailFails = true
  assert.equal((await end('VIOLATION')).status, 200)
  await runAfter()
  const [event] = ops as { kind: string; cases: { displayId: string; caseId: string }[] }[]
  assert.deepEqual([ops.length, event.kind, event.cases.sort((a, b) => a.displayId.localeCompare(b.displayId))], [1, 'STOP_MAIL_FAILED', [{ displayId: 'C-3', caseId: LED }, { displayId: 'C-9', caseId: ALONE }]])
})

test('違反のあとに結び直した契約が満了したら、代理の相談を開ける。先の日付だった契約は、始まるはずだった日を過ぎても残っていない', { skip }, async () => {
  ok(`${contract()}; ${contract({ id: NEXT, from: `${today} + 101`, to: `${today} + 400` })}`)
  await end('VIOLATION')
  // 解除が 600 日前だったことにする。始まるはずだった日(499 日前)より前に結び直した契約が、100 日前に満了した
  ok(`UPDATE coordinator_contracts SET starts_on = starts_on - 600, ends_on = ends_on - 600; UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'`)
  const again = id(314)
  ok(contract({ id: again, from: `${today} - 550`, to: `${today} - 100` }))
  assert.equal(await access(PROXY), '相談する側(代理)')
  const { body } = await callApi('admin/coordinators', 'GET')
  const states = (body.contracts as { id: string; state: string; leftover: boolean }[]).map((c) => [c.id, c.state, c.leftover])
  assert.deepEqual(states.sort(), [[CONTRACT, 'OVER', true], [NEXT, 'OVER', true], [again, 'OVER', true]])
  // 解除した日には、すべての契約が「終わった」と出て、90 日の印はまだ付かない
  ok(`DELETE FROM coordinator_contracts; ${contract()}; ${contract({ id: NEXT, from: `${today} + 101`, to: `${today} + 400` })}`)
  await end('VIOLATION')
  const after = (await callApi('admin/coordinators', 'GET')).body.contracts as { state: string; leftover: boolean }[]
  assert.deepEqual(after.map((c) => [c.state, c.leftover]), [['OVER', false], ['OVER', false]])
  ok(`UPDATE coordinator_contracts SET starts_on = starts_on - 90, ends_on = ends_on - 90`)
  assert.ok(((await callApi('admin/coordinators', 'GET')).body.contracts as { leftover: boolean }[]).every((c) => c.leftover))
})

test('終える理由は 3 つだけ。理由のない終了は断る。画面の人(anon・authenticated)は DB の処理を呼べない', { skip }, async () => {
  ok(contract())
  for (const reason of [undefined, 'OTHER']) assert.equal((await end(reason)).status, 400)
  assert.match(db.sql(`SELECT end_coordinator_contract('${CONTRACT}', 'OTHER', NULL)`, 'service_role'), /unknown end reason/)
  for (const role of ['anon', 'authenticated']) assert.match(db.sql(`SELECT end_coordinator_contract('${CONTRACT}', 'EXPIRED', NULL)`, role), /permission denied/)
  assert.match(db.sql(`UPDATE coordinator_contracts SET end_reason = 'EXPIRED'`), /coordinator_contracts_end_reason/)
  assert.equal(row(), 'ACTIVE 100')
})

test('運営が契約を有効にする・期間を変えるとき、2 回目のお試しと、6 か月を超えるお試しは断る', { skip }, async () => {
  ok(contract({ plan: 'TRIAL', status: 'ENDED', from: "'2026-01-01'", to: "'2026-02-01'" }))
  ok(contract({ id: NEXT, status: 'REQUESTED', from: 'NULL', to: 'NULL' }))
  const confirm = (plan: string, startsOn: string, endsOn: string, contractId = NEXT) => patch({ action: 'CONFIRM', plan, signed: true, startsOn, endsOn }, contractId)
  assert.equal((await confirm('TRIAL', '2027-01-08', '2027-07-07')).body.code, 'TRIAL_USED')
  assert.equal((await confirm('ANNUAL', '2027-01-08', '2028-01-07')).status, 200)
  const other = id(313)
  ok(contract({ org: OTHER_ORG, id: other, plan: 'TRIAL', status: 'REQUESTED', from: 'NULL', to: 'NULL' }))
  assert.equal((await confirm('TRIAL', '2027-01-08', '2027-07-08', other)).body.code, 'TRIAL_TOO_LONG')
  assert.equal((await confirm('TRIAL', '2027-01-08', '2027-07-07', other)).status, 200)
  assert.equal((await patch({ action: 'CHANGE_PERIOD', startsOn: '2027-01-08', endsOn: '2027-07-08' }, other)).body.code, 'TRIAL_TOO_LONG')
  assert.equal((await patch({ action: 'CHANGE_PERIOD', startsOn: '2027-01-08', endsOn: '2027-06-30' }, other)).status, 200)
})

// ---------------------------------------------------------------------------
// 引き継ぎコード
// ---------------------------------------------------------------------------
const key = (n: number) => ({ 'Idempotency-Key': id(400 + n) })
const reissue = (n: number, caseId = PROXY) => callApi('cases/[id]/handover-code', 'POST', { params: { id: caseId }, headers: key(n) })
const reissueByTeam = (n: number, caseId = PROXY) => callApi('admin/cases/[id]/handover-code', 'POST', { params: { id: caseId }, headers: key(n) })
async function takeOver(code: unknown, user = P.相談者) {
  const before = me
  me = user
  const r = await callApi('handover', 'POST', { json: { code } })
  me = before
  return r.status
}

test('コードを再発行すると、前のコードは使えず、新しいコードで引き継げる。引き継いだあとは再発行できない', { skip }, async () => {
  ok(contract({ to: `${today} - 1` }))
  const { issueHandoverCode } = (await import(join(process.cwd(), 'src/lib/server/handover.ts'))) as typeof import('../../src/lib/server/handover')
  const first = await issueHandoverCode(PROXY, STAFF, null)
  // 期限が切れ、まちがいが続いたコードでも、出し直せば使える
  ok("UPDATE case_handover_codes SET expires_at = '2026-01-01', failed_attempts = 5")
  const second = await reissue(1)
  assert.equal(second.status, 200)
  assert.notEqual(second.body.code, first.code)
  // 返事が届かずに押し直しても、同じコード。同時でも同じ
  assert.deepEqual((await Promise.all([reissue(1), reissue(1)])).map((r) => r.body.code), [second.body.code, second.body.code])
  assert.equal(await takeOver(first.code), 404)
  assert.equal(await takeOver(second.body.code), 200)
  assert.equal(ok(`SELECT owner_user_id FROM cases WHERE id = '${PROXY}'`), P.相談者)
  assert.equal(await access(PROXY), 'なし')
  assert.equal((await reissue(2)).status, 404)
  assert.deepEqual([(await reissueByTeam(2)).status, (await reissueByTeam(2)).body.code], [409, 'WRONG_STATE'])
  // コードも、そのハッシュも、記録に残さない
  assert.equal(ok("SELECT count(*) FROM audit_logs WHERE action = 'case.handover_reissue' AND metadata = '{}'"), '3')
})

test('再発行できるのは、登録した団体の担当者だけ。止めた団体・違反で解除した団体・終わった相談では、できない', { skip }, async () => {
  ok(contract())
  me = P.相談者
  assert.equal((await reissue(1)).status, 404)
  me = STAFF
  ok(`UPDATE cases SET assignee_user_id = '${P.メンバー}' WHERE id = '${PROXY}'`)
  assert.equal((await reissue(1)).status, 403)
  ok(`UPDATE cases SET assignee_user_id = '${STAFF}'; UPDATE cases SET status = 'CLOSED' WHERE id = '${PROXY}'`)
  assert.equal((await reissue(1)).body.code, 'CLOSED')
  // 支えている相談(代理でない)では、できない
  assert.equal((await reissue(1, LED)).status, 404)
  ok(`UPDATE cases SET status = 'OPEN', is_sensitive = true WHERE id = '${PROXY}'`)
  mfa = false
  assert.equal((await reissue(1)).body.code, 'MFA_REQUIRED')
  mfa = true
  assert.equal((await end('VIOLATION')).status, 200)
  assert.equal((await reissue(1)).status, 404)
  assert.equal(ok('SELECT count(*) FROM case_handover_codes'), '0')
})

test('再発行は 1 つの相談に 1 日 5 回まで。同じ送信の押し直しは数えない', { skip }, async () => {
  ok(contract())
  for (let n = 1; n <= 5; n += 1) {
    assert.equal((await reissue(n)).status, 200, String(n))
    assert.equal((await reissue(n)).status, 200)
  }
  assert.equal((await reissue(6)).status, 429)
  assert.equal((await reissue(5)).status, 200)
  // ほかの相談は、別に数える
  assert.equal((await reissue(6, PROXY_MATCHED)).status, 200)
})

test('運営は、団体が止まった代理の相談でもコードを発行でき、だれが発行したかが残る。代理でない相談では発行できない', { skip }, async () => {
  ok(contract())
  await end('VIOLATION')
  const issued = await reissueByTeam(1)
  assert.equal(issued.status, 200)
  assert.equal(ok("SELECT concat_ws(' ', actor_user_id, target_id, metadata) FROM audit_logs WHERE action = 'admin.handover_reissue'"), `${P.運営} ${PROXY} {"display_id": "C-1"}`)
  assert.equal(await takeOver(issued.body.code), 200)
  assert.equal((await reissueByTeam(2, LED)).status, 409)
  ok(`UPDATE cases SET status = 'CANCELLED' WHERE id = '${PROXY_MATCHED}'`)
  assert.equal((await reissueByTeam(2, PROXY_MATCHED)).status, 409)
})

test('登録した団体の人は、手元のコードで自分のアカウントに引き継げない。抜けた人も、ほかの団体にいる登録した担当者も', { skip }, async () => {
  ok(contract())
  const { code } = (await reissue(1)).body
  const owner = () => ok(`SELECT owner_user_id IS NULL FROM cases WHERE id = '${PROXY}'`)
  const refused = async (user: string) => {
    me = user
    const r = await callApi('handover', 'POST', { json: { code } })
    me = STAFF
    return [r.status, r.body.code, owner()]
  }
  const no = [403, 'OWN_ORGANIZATION', 't']
  assert.deepEqual(await refused(STAFF), no)
  // 団体を抜けた人
  ok(`DELETE FROM organization_memberships WHERE user_id = '${P.メンバー}' AND organization_id = '${COORDINATOR}'; INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${COORDINATOR}', '${P.メンバー}', 'MEMBER', 'LEFT')`)
  assert.deepEqual(await refused(P.メンバー), no)
  // 所属の行がなくても、登録した担当者
  ok(`UPDATE cases SET proxy_by_user_id = '${P.管理者}' WHERE id = '${PROXY}'`)
  assert.deepEqual(await refused(P.管理者), no)
  // 契約を解除したあとも同じ。断っても、コードは本人のために残る
  await end('VIOLATION')
  assert.deepEqual(await refused(STAFF), no)
  assert.equal(await takeOver(code), 200)
})

test('運営が発行したコードが使えるあいだは、団体は再発行できない。運営の回数は、団体の回数と別に数える', { skip }, async () => {
  ok(contract())
  for (let n = 1; n <= 5; n += 1) assert.equal((await reissue(n)).status, 200)
  assert.equal((await reissue(6)).status, 429)
  const team = await reissueByTeam(7)
  assert.equal(team.status, 200)
  ok('TRUNCATE rate_limit_hits')
  assert.deepEqual([(await reissue(8)).status, (await reissue(8)).body.code], [409, 'TEAM_ISSUED'])
  for (let n = 9; n <= 12; n += 1) assert.equal((await reissueByTeam(n)).status, 200)
  // 期限が切れた・まちがいが続いて使えなくなったコードなら、団体が出し直せる
  for (const spent of ["expires_at = now() - interval '1 minute'", 'failed_attempts = 5']) {
    ok(`UPDATE case_handover_codes SET created_by_user_id = '${P.運営}', expires_at = now() + interval '1 day', failed_attempts = 0; UPDATE case_handover_codes SET ${spent}`)
    assert.equal((await reissue(spent.length)).status, 200, spent)
  }
})

test('コードの行がまだない相談で、違う送信が同時に来ても、どちらも失敗にならず、あとから書いたほうのコードが使える', { skip }, async () => {
  ok(contract())
  const results = await Promise.all([reissue(1), reissue(2), reissue(3)])
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200])
  assert.equal(ok(`SELECT count(*) FROM case_handover_codes WHERE case_id = '${PROXY}'`), '1')
  const used = []
  for (const r of results) used.push(await takeOver(r.body.code))
  assert.deepEqual(used.sort(), [200, 404, 404])
})

// ---------------------------------------------------------------------------
// メール
// ---------------------------------------------------------------------------
async function endNotices(): Promise<number> {
  process.env.CRON_SECRET = 'x'.repeat(32)
  const r = await callApi('cron/contract-notices', 'GET', { headers: { Authorization: `Bearer ${'x'.repeat(32)}` } })
  assert.equal(r.status, 200)
  return r.body.sent as number
}

test('終了日の 90 日前から前の日まで、窓口に 1 通だけ送る。続きの契約・申し込みがある団体、止めた団体には送らない', { skip }, async () => {
  for (const [shift, expected] of [[91, 0], [90, 1], [1, 1], [0, 0]]) {
    ok(`DELETE FROM coordinator_contracts; ${contract({ to: `${today} + ${shift}` })}`)
    assert.equal(await endNotices(), expected, String(shift))
  }
  mails = []
  ok(`DELETE FROM coordinator_contracts; ${contract({ to: `${today} + 90`, plan: 'TRIAL', from: `${today} - 10` })}`)
  assert.deepEqual([...await Promise.all([endNotices(), endNotices()])].sort(), [0, 1])
  assert.equal(await endNotices(), 0)
  const [y, m, d] = day(90).split('-').map(Number)
  assert.deepEqual([mails.length, mails[0].to, mails[0].subject], [1, 'window@example.com', `明日もsamasama: コーディネーターの契約は${y}年${m}月${d}日に終了します`])
  assert.ok(mails[0].text.includes(`「見本市役所」のコーディネーターの契約は、${y}年${m}月${d}日に終了します`), mails[0].text)
  assert.ok(mails[0].text.includes('https://app.example/support/coordinator/contract?face=org:'))
  const quiet: Record<string, string> = {
    あとに続く契約: contract({ id: NEXT, from: `${today} + 91`, to: `${today} + 400` }), 本契約の申し込み: contract({ id: NEXT, status: 'REQUESTED', from: 'NULL', to: 'NULL' }),
    止めた団体: `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${COORDINATOR}'`, 終えた契約: `SELECT end_coordinator_contract('${CONTRACT}', 'EXPIRED', NULL)`,
  }
  for (const [name, change] of Object.entries(quiet)) {
    ok(`DELETE FROM coordinator_contracts; UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'; ${contract({ to: `${today} + 90` })}; ${change}`)
    assert.equal(await endNotices(), 0, name)
  }
})

test('送っていないと分かる失敗だけ、次の日に送り直す。終了日を変えたら、もう一度送る。本番のほかでは、試しの宛先だけ', { skip }, async () => {
  ok(contract({ to: `${today} + 30` }))
  deployEnv = 'staging'
  assert.equal(await endNotices(), 0)
  assert.equal(ok('SELECT end_notice_sent_at IS NULL FROM coordinator_contracts'), 't')
  deployEnv = 'production'
  failWith = 'E_RATE_LIMIT_EXCEEDED'
  assert.equal(await endNotices(), 0)
  failWith = null
  assert.equal(await endNotices(), 1)
  await patch({ action: 'CHANGE_PERIOD', startsOn: day(-100), endsOn: day(30) })
  assert.equal(await endNotices(), 0)
  await patch({ action: 'CHANGE_PERIOD', startsOn: day(-100), endsOn: day(60) })
  failWith = 'timeout'
  assert.equal(await endNotices(), 0)
  failWith = null
  // 届いたか分からない分は、送り直さない
  assert.equal(await endNotices(), 0)
})

test('契約が終わった団体の連絡先には、引き継ぎ前の代理の相談の知らせだけを送る', { skip }, async () => {
  const { notifyConsultees, notifyWithContact } = (await import(join(process.cwd(), 'src/lib/server/organizationContact.ts'))) as typeof import('../../src/lib/server/organizationContact')
  const to = async (run: () => Promise<void>) => { mails = []; await run(); return mails.map((m) => m.to) }
  ok(contract({ to: `${today} - 1` }))
  assert.deepEqual(await to(() => notifyConsultees(PROXY, 'NEW_OFFER')), ['office@example.com'])
  assert.deepEqual(await to(() => notifyWithContact([], COORDINATOR, 'CHOSEN')), [])
  ok(`UPDATE cases SET owner_user_id = '${P.相談者}' WHERE id = '${PROXY}'`)
  assert.deepEqual(await to(() => notifyConsultees(PROXY, 'NEW_OFFER')), [])
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${COORDINATOR}'`)
  assert.deepEqual(await to(() => notifyConsultees(PROXY_MATCHED, 'NEW_OFFER')), [])
})
