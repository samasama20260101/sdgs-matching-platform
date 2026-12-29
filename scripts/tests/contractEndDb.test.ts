// コーディネーターの契約の終わり(migrations/v2_51): お試しの決まり・理由つきの終了・違反のときの停止・引き継ぎコードの再発行・90 日前のメール。実行: npm run test:units
// 移行をすべて流した DB に、アプリと同じ service_role で、本物の API をつないで確かめる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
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
        const contracts = json(`SELECT status, starts_on, ends_on, end_reason FROM coordinator_contracts WHERE organization_id = '${g.id}'`).map((c) => ({ status: c.status!, startsOn: c.starts_on, endsOn: c.ends_on, endReason: c.end_reason }))
        const day = ok(`SELECT ${today}`)
        return { organizationId: g.id, supporter: g.purpose !== 'CONSULT', ...supportStanding(g.vetting_status!, contracts, day), contractStartsOn: upcomingStart(contracts, day) }
      }) }
    },
  },
  '@/lib/server/mfaPolicy': { requireMfaForSensitive: () => true },
  '@/lib/server/unmatchedCases': { escalateSoon: async () => undefined },
  '@/lib/server/recruitmentNotices': { sendRecruitmentNoticesSoon: async () => undefined },
  '@/lib/server/leadNotices': { sendLeadNoticesSoon: async () => undefined },
  '@/lib/server/notifyUser': {
    openMailer: async () => mailer,
    mayReceiveBulkMail: (to: string) => deployEnv === 'production' || to === 'test@example.com',
    consulteeUserIds: async (caseId: string) => json(`SELECT owner_user_id, assignee_user_id FROM cases WHERE id = '${caseId}'`).flatMap((c) => [c.owner_user_id, c.assignee_user_id]).filter(Boolean),
    notifyUsers: async (userIds: string[], kind: string) => { members.push(...userIds.map((u) => `${kind} ${u}`)); return [] },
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
  assert.equal(ok(`SELECT end_coordinator_contract('${NEXT}', 'CONVENIENCE')`, 'service_role'), 't')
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

test('違反で解除すると、停止・始まっていない契約の終了も一緒に行われ、相談は開けず、主担当が移り、相談者に知らせる', { skip }, async () => {
  ok(`${contract()}; ${contract({ id: NEXT, from: `${today} + 101`, to: `${today} + 400` })}; UPDATE cases SET assignee_user_id = '${P.相談者}' WHERE id = '${LED}'`)
  // 自分の代理の相談を自分で支えている分は、知らせても読む人がいない
  ok(`INSERT INTO offers (case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES ('${PROXY_MATCHED}', 'ORGANIZATION', '${STAFF}', '${COORDINATOR}', '${STAFF}', 'x', 'ACCEPTED', 2, now())`)
  assert.equal((await end('VIOLATION')).status, 200)
  assert.deepEqual([row(), row(NEXT), vetting()], ['ENDED VIOLATION 0', 'ENDED VIOLATION 101', 'SUSPENDED'])
  assert.equal(ok(`SELECT supporter_organization_id FROM offers WHERE case_id = '${LED}' AND accepted_order = 1`), ORG)
  assert.deepEqual([await access(PROXY), await access(PROXY_MATCHED), await access(LED)], ['なし', 'なし', 'なし'])
  await runAfter()
  assert.equal(ok("SELECT string_agg(case_id || content, ',') FROM messages WHERE message_type = 'SYSTEM'"), `${LED}{"key":"supporterStopped","params":{"name":"見本市役所"}}`)
  assert.deepEqual([...new Set(members)], [`SUPPORTER_STOPPED ${P.相談者}`])
  // 停止だけを解いても、違反で解除した契約の続きは認めない
  ok(`UPDATE organizations SET vetting_status = 'NOT_APPLIED' WHERE id = '${COORDINATOR}'`)
  assert.deepEqual([await access(PROXY), await access(LED)], ['なし', 'なし'])
  assert.equal(ok(`SELECT metadata->>'reason' FROM audit_logs WHERE action = 'admin.coordinator_contract'`), 'VIOLATION')
})

test('終える理由は 3 つだけ。理由のない終了は断る。画面の人(anon・authenticated)は DB の処理を呼べない', { skip }, async () => {
  ok(contract())
  for (const reason of [undefined, 'OTHER']) assert.equal((await end(reason)).status, 400)
  assert.match(db.sql(`SELECT end_coordinator_contract('${CONTRACT}', 'OTHER')`, 'service_role'), /unknown end reason/)
  for (const role of ['anon', 'authenticated']) assert.match(db.sql(`SELECT end_coordinator_contract('${CONTRACT}', 'EXPIRED')`, role), /permission denied/)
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
    止めた団体: `UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${COORDINATOR}'`, 終えた契約: `SELECT end_coordinator_contract('${CONTRACT}', 'EXPIRED')`,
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
