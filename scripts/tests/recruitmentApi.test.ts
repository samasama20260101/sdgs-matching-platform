// 手伝いの募集の API(#242)を、移行をすべて流した使い捨ての Postgres と、本物のログインの関門につないで動かす。実行: npm run test:units
//   1. だれが何を見られるか・できるか(人 × API の総当たり)
//   2. 団体に渡るのは本人が選んだ物だけ。運営には、名前も写しも渡らない
//   3. 状態が変わったときの答え・知らせ・操作の記録
//   4. 参加が決まったあとの、やりとり・来てくれたかの確定・90 日の片付けのあと
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { stubModules, supabaseOn, callApi } from './apiOnPostgres'
import { recruitmentDb, id, today, COORDINATOR, JOB, JOB_B, NAME, ORG, OTHER_JOB, OTHER_ORG, P } from './recruitmentFixture'
import { addDays } from '../../src/lib/domain/recruitment'
import { todayInTokyo } from '../../src/lib/domain/age'
import { CURRENT_PRIVACY_VERSION, CURRENT_SUPPORTER_TERMS_VERSION, CURRENT_TERMS_VERSION } from '../../src/lib/validation/person'

const db = recruitmentDb('recruitmentApi', 55449)
const { skip, ok } = db
const base = supabaseOn(db)
// 埋め込み(所属に付く団体、利用者に付く同意)は、同じ形のビューで読む
const VIEWS: Record<string, string> = { organization_memberships: 'memberships_joined', users: 'users_joined' }
const from = (table: string) => base.from(VIEWS[table] ?? table)
const tokenOf = (sub: string, aal: string) => `x.${Buffer.from(JSON.stringify({ sub, aal })).toString('base64')}.x`
const getUser = async (token: string) => ({ data: { user: { id: JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()).sub } }, error: null })
let notices: string[] = []
const names = new Map(Object.entries(P).map(([name, user]) => [user, name]))
const told = (kind: string, users: string[], more = '') => { notices.push(`${kind} ${users.map((u) => names.get(u)).sort().join('・')}${more}`) }
const { runAfter } = stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: { ...base, from, auth: { getUser }, storage: { from: () => ({ download: async () => ({ data: new Blob(['photo']), error: null }) }) } } },
  '@/lib/server/notifyUser': { notifyUsers: async (users: string[], kind: string, path?: string) => { if (users.length > 0) told(kind, users, path ? ` ${path}` : ''); return [] } },
  '@/lib/server/organizationContact': { notifyWithContact: async (users: string[], org: string, kind: string, path: string) => told(kind, users, ` +連絡先${org === ORG ? '' : '(別の団体)'} ${path}`) },
  '@/lib/server/keyedHash': { keyedHash: async (scope: string, key: string) => Buffer.from(`${scope}:${key}`).toString('hex').padEnd(64, '0').slice(-64) },
})

before(() => {
  if (skip) return
  db.start()
  ok(`CREATE VIEW memberships_joined AS SELECT m.*, (SELECT to_json(o) FROM organizations o WHERE o.id = m.organization_id) AS organizations FROM organization_memberships m;
    CREATE VIEW users_joined AS SELECT u.*, (SELECT coalesce(json_agg(c), '[]') FROM user_consents c WHERE c.user_id = u.id) AS user_consents FROM users u;
    GRANT SELECT ON memberships_joined, users_joined TO service_role;
    INSERT INTO regions (code, country, level, name_local, name_en) VALUES ('JP-13', 'JP', 'prefecture', '東京都', 'Tokyo') ON CONFLICT DO NOTHING`)
})
after(() => { if (!skip) db.stop() })

// 花子: 定員 3 人の募集に応募中(得意なことだけを選んだ)。顔写真を載せている / 次郎: 同じ募集で参加が決まった(何も選んでいない)
let waiting = '', confirmed = ''
function reset() {
  notices = []
  db.reset()
  ok(`INSERT INTO user_consents (user_id, document, version) SELECT u.id, d.document, d.version FROM users u, (VALUES ('TERMS', '${CURRENT_TERMS_VERSION}'), ('PRIVACY', '${CURRENT_PRIVACY_VERSION}'), ('SUPPORTER_TERMS', '${CURRENT_SUPPORTER_TERMS_VERSION}')) AS d (document, version);
    UPDATE supporter_profiles SET photo_path = user_id || '/${id(91)}.jpg' WHERE user_id IN ('${P.花子}', '${P.次郎}')`)
  waiting = db.apply(JOB_B, P.花子, [true, false, false], 'よろしくお願いします').application_id as string
  confirmed = db.applied(JOB_B, P.次郎)
  db.decide(confirmed, 'CONFIRM')
}
beforeEach(() => {
  if (skip) return
  process.env.RECRUITMENTS_OPEN = 'true'
  reset()
})

type Answer = { status: number; body: Record<string, unknown>; text: string }
async function call(user: string | null, path: string, method = 'GET', params: Record<string, string> = {}, json?: unknown, headers: Record<string, string> = {}, query = ''): Promise<Answer> {
  const login: Record<string, string> = user ? { Authorization: `Bearer ${tokenOf(user, 'aal2')}` } : {}
  const { status, body } = await callApi(path, method, { params, json, headers: { ...login, ...headers }, query })
  return { status, body, text: JSON.stringify(body) }
}
const day = (n: number) => addDays(todayInTokyo(), n)
const NEW = { title: '会場の受付', body: '受付をします', dateKind: 'DAY', heldOn: day(20), startsAt: '09:00', endsAt: '11:00', capacity: 2, applyBy: day(15), regionCode: 'JP-13', place: '見本公園', remoteOk: false, payment: null, insurance: 'NONE' }
const SHARE = { shareSkills: false, shareRegion: false, shareRemote: false, note: '' }
const PERSON = 'support/recruitments', MINE = 'support/recruit-applications', TEAM = 'support/orgs/[id]/recruitments', ADMIN = 'admin/recruitments'
const actions = {
  find: (u: string | null, query = '') => call(u, PERSON, 'GET', {}, undefined, {}, query),
  open: (u: string | null, job = JOB) => call(u, `${PERSON}/[id]`, 'GET', { id: job }),
  apply: (u: string | null, job = JOB, share: object = SHARE) => call(u, `${PERSON}/[id]/application`, 'POST', { id: job }, share),
  mine: (u: string | null) => call(u, MINE),
  application: (u: string | null, a = waiting) => call(u, `${MINE}/[id]`, 'GET', { id: a }),
  leave: (u: string | null, a = waiting, action = 'WITHDRAW') => call(u, `${MINE}/[id]`, 'PATCH', { id: a }, { action }),
  team: (u: string | null, org = ORG) => call(u, TEAM, 'GET', { id: org }),
  post: (u: string | null, input: object = NEW, org = ORG, headers = {}) => call(u, TEAM, 'POST', { id: org }, input, headers),
  job: (u: string | null, job = JOB_B, org = ORG) => call(u, `${TEAM}/[rid]`, 'GET', { id: org, rid: job }),
  change: (u: string | null, change: object = { action: 'CLOSE' }, job = JOB_B, org = ORG) => call(u, `${TEAM}/[rid]`, 'PATCH', { id: org, rid: job }, change),
  decide: (u: string | null, a = waiting, action = 'CONFIRM', job = JOB_B, org = ORG) => call(u, `${TEAM}/[rid]/applications/[aid]`, 'PATCH', { id: org, rid: job, aid: a }, { action }),
  watch: (u: string | null) => call(u, ADMIN),
  read: (u: string | null, a = confirmed, query = '') => call(u, `${MINE}/[id]/messages`, 'GET', { id: a }, undefined, {}, query),
  send: (u: string | null, content: unknown = 'よろしくお願いします', a = confirmed, headers = {}) => call(u, `${MINE}/[id]/messages`, 'POST', { id: a }, { content }, headers),
  talks: (u: string | null, face = 'individual') => call(u, `${MINE}/talks`, 'GET', {}, undefined, {}, `?face=${face}`),
  records: (u: string | null) => call(u, 'support/contributions'),
  stop: (u: string | null, reason = '通報があったため', job = JOB_B) => call(u, `${ADMIN}/[id]`, 'PATCH', { id: job }, { action: 'STOP', reason }),
}
// 顔写真は画像を返すので、状態だけを見る
async function photo(user: string | null, a = waiting): Promise<number> {
  const { GET } = (await import('../../src/app/api/support/recruit-applications/[id]/photo/route')) as { GET: (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response> }
  const headers: Record<string, string> = user ? { Authorization: `Bearer ${tokenOf(user, 'aal2')}` } : {}
  return (await GET(new Request('https://example.invalid/api', { headers }), { params: Promise.resolve({ id: a }) })).status
}

test('人 × API の総当たり: できる人だけができ、できない人には募集・応募があることも教えない', { skip }, async () => {
  const columns = ['find', 'open', 'apply', 'mine', 'application', 'leave', 'team', 'post', 'job', 'change', 'decide', 'photo', 'watch', 'stop'] as const
  const table: Record<string, [string | null, number[]]> = {
    //                       探す 詳細 応募 一覧 自分 取下 団体 出す 詳細 変更 返事 写真 運営 停止
    応募した本人: [P.花子, [200, 200, 200, 200, 200, 200, 404, 404, 404, 404, 404, 404, 403, 403]],
    ほかの応募者: [P.次郎, [200, 200, 200, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    ほかの支え手: [P.三郎, [200, 200, 200, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    管理者: [P.管理者, [403, 403, 403, 200, 404, 404, 200, 200, 200, 200, 200, 200, 403, 403]],
    メンバー: [P.メンバー, [403, 403, 403, 200, 404, 404, 200, 403, 200, 403, 200, 200, 403, 403]],
    脱退した人: [P.脱退した人, [403, 403, 403, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    他団体の管理者: [P.他団体の管理者, [403, 403, 403, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    契約だけの団体の人: [P.契約だけの団体の人, [403, 403, 403, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    相談者: [P.相談者, [403, 403, 403, 200, 404, 404, 404, 404, 404, 404, 404, 404, 403, 403]],
    運営: [P.運営, [403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 200, 200]],
    ログインしていない人: [null, Array(14).fill(401)],
  }
  const readsName: string[] = []
  for (const [who, [user, expected]] of Object.entries(table)) {
    const got: number[] = []
    for (const column of columns) {
      const answer = column === 'photo' ? { status: await photo(user), text: '' } : await actions[column](user)
      got.push(answer.status)
      if (answer.text.includes(NAME.花子)) readsName.push(`${who} ${column}`)
      // どの答えにも、選んでいない項目・応募した人の利用者の番号・自己紹介は出ない
      if (user !== P.花子) assert.doesNotMatch(answer.text, new RegExp(`COMMUNITY:11.*JP-13|ひみつ|${P.花子}|${P.次郎}|phone_verified|auth_user_id|photo_path`), `${who} ${column}`)
      if (answer.status === 200 && ['apply', 'leave', 'post', 'change', 'decide', 'stop'].includes(column)) { await runAfter(); reset() }
    }
    assert.deepEqual(got, expected, who)
  }
  // 花子の本名を読めるのは、本人(応募の画面の、伝わる内容)と、応募した先の団体の今のメンバーだけ
  assert.deepEqual(readsName, ['応募した本人 open', '応募した本人 application', '管理者 job', 'メンバー job'])
})

test('ほかの団体の番号と組み合わせても、募集・応募・写真に届かない', { skip }, async () => {
  const other = P.他団体の管理者
  // 自分の団体の番号に、よその募集・応募を付ける
  for (const a of [actions.job(other, JOB_B, OTHER_ORG), actions.change(other, { action: 'CANCEL' }, JOB_B, OTHER_ORG), actions.decide(other, waiting, 'CONFIRM', JOB_B, OTHER_ORG), actions.decide(other, waiting, 'CONFIRM', OTHER_JOB, OTHER_ORG),
    // 同じ団体の、別の募集の番号 / 形の違う番号
    actions.decide(P.管理者, waiting, 'CONFIRM', JOB), actions.job(P.管理者, 'x'), actions.decide(P.管理者, 'x'), actions.open(P.花子, 'x'), actions.application(P.花子, 'x'), actions.stop(P.運営, '理由', id(99))]) {
    assert.equal((await a).status, 404)
  }
  assert.deepEqual([db.state(waiting), db.jobState(JOB_B)], ['APPLIED', 'OPEN'])
  // 契約だけの団体は、管理の人でも募集を出せず、見られない(支援団体として承認されていない)
  for (const a of [actions.team(P.契約だけの団体の人, COORDINATOR), actions.post(P.契約だけの団体の人, NEW, COORDINATOR)]) {
    const { status, body } = await a
    assert.deepEqual([status, body.code], [403, 'NOT_LISTED'])
  }
  // 契約だけの団体が支援団体として承認されれば、使える
  ok(`UPDATE organizations SET application = '{"purpose":"SUPPORT"}', vetting_status = 'APPROVED' WHERE id = '${COORDINATOR}'`)
  assert.equal((await actions.post(P.契約だけの団体の人, NEW, COORDINATOR)).status, 200)
})

test('停止・見送り・閉鎖の団体、利用停止・18歳未満・規約に同意していない人・2段階認証がまだの運営は使えない', { skip }, async () => {
  for (const change of [`vetting_status = 'SUSPENDED'`, `vetting_status = 'REJECTED'`, `vetting_status = 'APPLIED'`, `status = 'ARCHIVED'`]) {
    reset()
    ok(`UPDATE organizations SET ${change} WHERE id = '${ORG}'`)
    for (const a of [actions.team(P.管理者), actions.job(P.管理者), actions.decide(P.管理者, confirmed, 'CANCEL'), actions.post(P.管理者)]) assert.ok([403, 404].includes((await a).status), change)
    assert.notEqual(await photo(P.管理者), 200, change)
  }
  for (const [change, code] of [[`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`, 'SUSPENDED'], [`UPDATE users SET age_years = 17 WHERE id = '${P.花子}'`, 'UNDER_SUPPORTER_AGE'],
    [`DELETE FROM user_consents WHERE user_id = '${P.花子}' AND document = 'SUPPORTER_TERMS'`, 'SUPPORTER_CONSENT_REQUIRED'], [`DELETE FROM user_consents WHERE user_id = '${P.花子}'`, 'TERMS_CONSENT_REQUIRED']]) {
    reset()
    ok(change)
    for (const a of [actions.find(P.花子), actions.open(P.花子), actions.apply(P.花子)]) {
      const { status, body } = await a
      assert.deepEqual([status, body.code], [403, code])
    }
  }
  // 止められた人は、自分の応募も開けない
  ok(`UPDATE users SET is_suspended = true WHERE id = '${P.花子}'`)
  assert.deepEqual([(await actions.application(P.花子)).status, (await actions.leave(P.花子)).status], [403, 403])
  // 登録が止まっている人は、探せず応募もできないが、自分の応募は見られる
  reset()
  ok(`UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`)
  assert.deepEqual([(await actions.find(P.花子)).status, (await actions.apply(P.花子)).status, (await actions.mine(P.花子)).status, (await actions.application(P.花子)).body.view], [403, 403, 200, 'ENDED'])
  const { status, body } = await callApi(ADMIN, 'GET', { headers: { Authorization: `Bearer ${tokenOf(P.運営, 'aal1')}` } })
  assert.deepEqual([status, body.code], [403, 'MFA_REQUIRED'])
})

test('規約に同意し直していない人も、自分の応募を見て、取り下げと参加の取り消しができる(支え手向け利用規約 第5条4項)', { skip }, async () => {
  for (const documents of ["'SUPPORTER_TERMS'", "'TERMS', 'PRIVACY', 'SUPPORTER_TERMS'"]) {
    reset()
    ok(`DELETE FROM user_consents WHERE document IN (${documents}) AND user_id IN ('${P.花子}', '${P.次郎}')`)
    assert.deepEqual([((await actions.mine(P.花子)).body.applications as unknown[]).length, (await actions.application(P.花子)).body.canWithdraw, (await actions.application(P.次郎)).status, (await actions.leave(P.次郎)).status], [1, true, 404, 404])
    assert.deepEqual([(await actions.leave(P.花子)).body.status, (await actions.leave(P.次郎, confirmed, 'CANCEL')).body.status], ['WITHDRAWN', 'CANCELLED'])
    await runAfter()
    assert.equal(notices.length, 1)
  }
})

test('「メール」の通知がオフの人には、応募のときに受け取るかを聞き、選んだときだけオンにする。団体と運営には設定を返さない', { skip }, async () => {
  const setting = (u: string) => ok(`SELECT email_enabled FROM notification_prefs WHERE user_id = '${u}'`)
  assert.equal((await actions.open(P.三郎, JOB_B)).body.mailOff, true)
  assert.equal((await actions.apply(P.三郎, JOB_B)).body.mailSaved, true)
  assert.equal(setting(P.三郎), '')
  // 断られた応募では、設定を変えない
  await actions.change(P.管理者, { action: 'CLOSE' }, JOB)
  assert.equal((await actions.apply(P.三郎, JOB, { ...SHARE, mail: true })).status, 409)
  assert.equal(setting(P.三郎), '')
  assert.equal((await actions.apply(P.三郎, OTHER_JOB, { ...SHARE, mail: true })).body.mailSaved, true)
  assert.deepEqual([setting(P.三郎), (await actions.open(P.三郎, JOB_B)).body.mailOff], ['t', false])
  // ほかの設定は変えない
  ok(`INSERT INTO notification_prefs (user_id, email_enabled, match_email_enabled) VALUES ('${P.花子}', false, false)`)
  await actions.apply(P.花子, OTHER_JOB, { ...SHARE, mail: true })
  assert.equal(ok(`SELECT email_enabled || ' ' || match_email_enabled FROM notification_prefs WHERE user_id = '${P.花子}'`), 'true false')
  assert.doesNotMatch((await actions.job(P.管理者)).text + (await actions.watch(P.運営)).text, /mail/i)
})

type Applicant = { id: string; status: string; name: string | null; copy: Record<string, unknown> | null; photo: boolean }
const applicants = async (): Promise<Applicant[]> => (await actions.job(P.メンバー)).body.applicants as Applicant[]

test('団体に渡るのは、本名と本人が選んだ項目だけ。あとから登録を変えても写しは変わらない', { skip }, async () => {
  const [hanako, jiro] = await applicants()
  assert.deepEqual(hanako, { id: waiting, status: 'APPLIED', cancelledBy: null, appliedAt: (hanako as unknown as { appliedAt: string }).appliedAt, name: NAME.花子, copy: { skillAreas: ['COMPANY:4', 'COMMUNITY:11'], region: null, remoteOk: null, note: 'よろしくお願いします' }, photo: true })
  assert.deepEqual([jiro.name, jiro.copy], [NAME.次郎, { skillAreas: null, region: null, remoteOk: null, note: null }])
  ok(`UPDATE supporter_profiles SET real_name = 'あとの名前', skill_areas = '{COMPANY:1}' WHERE user_id = '${P.花子}'`)
  assert.deepEqual((await applicants())[0], hanako)
  // 本人は、渡した写しを見られる
  const own = (await actions.application(P.花子)).body
  assert.deepEqual([own.view, own.canWithdraw, own.canCancel, own.shared], ['WAITING', true, false, { name: NAME.花子, ...hanako.copy }])
  // 地域と、離れた場所からできるかを選んだとき
  await actions.apply(P.三郎, JOB_B, { ...SHARE, shareRegion: true, shareRemote: true })
  assert.deepEqual((await applicants()).find((a) => a.name === NAME.三郎)?.copy, { skillAreas: null, region: { country: 'JP', code: null, name: null }, remoteOk: false, note: null })
  await actions.leave(P.花子)
  await actions.apply(P.花子, JOB_B, { ...SHARE, shareRegion: true })
  assert.deepEqual((await applicants()).find((a) => a.id === waiting)?.copy, { skillAreas: null, region: { country: 'JP', code: 'JP-13', name: { local: '東京都', en: 'Tokyo' } }, remoteOk: null, note: null })
})

test('取り下げた人・見送った人は団体の画面から消え、決まったあとに抜けた人は本名だけが残る。写真は今載せている物だけ', { skip }, async () => {
  assert.deepEqual([await photo(P.メンバー), await photo(P.メンバー, confirmed)], [200, 200])
  ok(`UPDATE supporter_profiles SET photo_path = NULL WHERE user_id = '${P.花子}'`)
  assert.deepEqual([await photo(P.メンバー), (await applicants())[0].photo], [404, false])
  await actions.leave(P.次郎, confirmed, 'CANCEL')
  await actions.decide(P.メンバー, waiting, 'DECLINE')
  assert.deepEqual((await applicants()).map((a) => [a.status, a.name, a.copy, a.photo]), [['CANCELLED', NAME.次郎, null, false]])
  assert.deepEqual([await photo(P.メンバー, confirmed), (await actions.application(P.花子)).body.view], [404, 'DECLINED'])
  // 退会した人は、名前も残らない
  ok(`SELECT withdraw_person('${P.次郎}')`)
  assert.deepEqual((await applicants()).map((a) => [a.status, a.name]), [['CANCELLED', null]])
})

test('運営の一覧は、募集の中身と人数だけ', { skip }, async () => {
  const { body, text } = await actions.watch(P.運営)
  const item = (body.recruitments as Record<string, unknown>[]).find((r) => r.id === JOB_B)!
  assert.deepEqual(Object.keys(item).sort(), ['applyBy', 'body', 'capacity', 'createdAt', 'dateKind', 'endsAt', 'heldOn', 'id', 'insurance', 'organizationId', 'organizationName', 'payment', 'phase', 'place', 'regionCode', 'regionName', 'remoteOk', 'startsAt', 'taken', 'title', 'waiting'])
  assert.deepEqual([item.taken, item.waiting, body.nextOffset], [1, 1, null])
  assert.doesNotMatch(text, /本名|よろしくお願いします|COMPANY|applicant|shared|message/)
})

test('探す: 募集中の物だけを、日にちが近い順に返す。応募した人のことは、決まった人数だけ', { skip }, async () => {
  ok(`UPDATE recruitments SET held_on = ${today} + 8 WHERE id = '${OTHER_JOB}'; UPDATE recruitments SET region_code = 'JP-14' WHERE id = '${JOB}'`)
  const { body } = await actions.find(P.花子)
  const items = body.items as Record<string, unknown>[]
  assert.deepEqual([body.total, body.nextOffset, items.map((r) => r.id), items.map((r) => r.match), items.map((r) => r.taken)], [3, null, [OTHER_JOB, JOB, JOB_B], [false, true, true], [0, 0, 1]])
  assert.ok(!Object.keys(items[2]).some((k) => /waiting|applic|issue/i.test(k)))
  assert.deepEqual([((await actions.find(P.花子, '?local=1')).body.items as { id: string }[]).map((r) => r.id), (await actions.find(P.三郎, '?local=1')).body.total], [[OTHER_JOB, JOB_B], 0])
  // 締め切った募集は、応募した人にだけ見える
  await actions.change(P.管理者)
  assert.deepEqual([(await actions.find(P.花子)).body.total, (await actions.open(P.三郎, JOB_B)).status, (await actions.open(P.花子, JOB_B)).status], [2, 404, 200])
})

test('応募: 同じ応募は 1 件のまま。できないときは理由の印を返す', { skip }, async () => {
  const codes: string[] = []
  const tryApply = async (u: string, job: string, share: object = SHARE) => { const r = await actions.apply(u, job, share); codes.push(`${r.status} ${r.body.code ?? r.body.status}`); return r }
  const first = await tryApply(P.三郎, JOB)
  assert.equal((await tryApply(P.三郎, JOB)).body.id, first.body.id)
  await runAfter()
  assert.deepEqual(notices, [`RECRUIT_APPLIED 管理者 +連絡先 /support/org/${ORG}/recruitments/${JOB}`])
  await actions.decide(P.メンバー, first.body.id as string, 'CONFIRM', JOB)
  await tryApply(P.花子, JOB)
  await tryApply(P.花子, JOB, { ...SHARE, note: 'あ'.repeat(501) })
  await tryApply(P.花子, JOB, {})
  ok(`UPDATE supporter_profiles SET phone_verified_at = NULL WHERE user_id = '${P.花子}'`)
  await tryApply(P.花子, OTHER_JOB)
  ok(`UPDATE supporter_profiles SET phone_verified_at = now() WHERE user_id = '${P.花子}'; UPDATE recruitments SET apply_by = ${today} - 1 WHERE id = '${OTHER_JOB}';
    INSERT INTO supporter_profiles (user_id, real_name, phone_verified_at) VALUES ('${P.メンバー}', '本名 団子', now())`)
  await tryApply(P.花子, OTHER_JOB)
  await tryApply(P.メンバー, JOB_B)
  await actions.decide(P.メンバー, waiting, 'DECLINE')
  await tryApply(P.花子, JOB_B)
  assert.deepEqual(codes, ['200 APPLIED', '200 APPLIED', '409 FULL', '400 INVALID', '400 INVALID', '403 PHONE_REQUIRED', '409 CLOSED', '403 OWN_ORGANIZATION', '409 DECIDED'])
})

test('知らせ: 応募は同じ募集で 1 日 1 通。決定と見送りは同じ種類。決まった人が抜けたら団体に、返事の前の取り下げは知らせない', { skip }, async () => {
  await actions.apply(P.三郎, JOB_B)
  await actions.leave(P.花子)
  await actions.apply(P.花子, JOB_B)
  await runAfter()
  assert.equal(notices.filter((n) => n.startsWith('RECRUIT_APPLIED')).length, 1)
  notices = []
  await actions.leave(P.三郎, (await actions.mine(P.三郎)).body.applications ? ((await actions.mine(P.三郎)).body.applications as { id: string }[])[0].id : '')
  await runAfter()
  assert.deepEqual(notices, [])
  await actions.decide(P.メンバー)
  await runAfter()
  await actions.leave(P.花子, waiting, 'CANCEL')
  await runAfter()
  assert.deepEqual(notices, ['RECRUIT_DECIDED 花子', `RECRUIT_CANCELLED 管理者 +連絡先 /support/org/${ORG}/recruitments/${JOB_B}`])
  // 断られた操作では、だれにも知らせない
  notices = []
  const again = await actions.leave(P.花子, waiting, 'CANCEL')
  await runAfter()
  assert.deepEqual([again.status, again.body.code, again.body.status, notices], [409, 'CHANGED', 'CANCELLED', []])
  // 出した人が団体を抜けていれば、管理者に知らせる
  ok(`UPDATE recruitments SET created_by_user_id = '${P.脱退した人}'`)
  await actions.leave(P.次郎, confirmed, 'CANCEL')
  await runAfter()
  assert.match(notices[0], /^RECRUIT_CANCELLED 管理者 /)
})

test('中止と運営の停止: 応募した人に 1 回ずつ知らせ、記録を残す。2 回目は「終わりました」', { skip }, async () => {
  for (const [stop, change] of [[() => actions.change(P.管理者, { action: 'CANCEL' }), 'recruitment.change'], [() => actions.stop(P.運営), 'admin.recruitment_stop']] as const) {
    reset()
    assert.equal((await stop()).status, 200)
    await runAfter()
    assert.deepEqual(notices, ['RECRUIT_DECIDED 次郎・花子'])
    assert.deepEqual([(await actions.application(P.花子)).body.view, (await actions.application(P.次郎, confirmed)).body.view], ['STOPPED', 'STOPPED'])
    const again = await stop()
    await runAfter()
    assert.deepEqual([again.status, again.body.code, notices.length], [409, 'FINISHED', 1])
    assert.equal(ok(`SELECT count(*) FROM audit_logs WHERE action = '${change}' AND target_id = '${JOB_B}'`), '1')
  }
  assert.equal(ok(`SELECT metadata ->> 'reason' FROM audit_logs WHERE action = 'admin.recruitment_stop'`), '通報があったため')
  // 理由が空なら止めない。止めた理由は、団体にも応募した人にも返さない
  assert.equal((await actions.stop(P.運営, ' ', JOB)).status, 400)
  assert.doesNotMatch((await actions.job(P.管理者)).text + (await actions.application(P.花子)).text, /通報/)
})

test('まとめての取り消しは、残りがなくなるまで知らせる。同じ人には 1 回だけ', { skip }, async () => {
  // 1 回に取り出す 200 件より多い応募を、2 件の募集に作る
  ok(`INSERT INTO users (id, auth_user_id, role, display_name) SELECT u, u, 'PERSON', 'よびな' FROM generate_series(1, 230) n, LATERAL (SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid AS u) x;
    INSERT INTO recruitment_applications (recruitment_id, user_id, status, shared_name) SELECT j::uuid, u.id, 'APPLIED', '本名' FROM users u, unnest(ARRAY['${JOB}', '${JOB_B}']) j WHERE u.id::text LIKE '00000000-0000-4000-9000-%'`)
  ok(`UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`, 'service_role')
  const { sendRecruitmentNotices } = (await import('../../src/lib/server/recruitmentNotices')) as typeof import('../../src/lib/server/recruitmentNotices')
  assert.equal(await sendRecruitmentNotices(), 462)
  assert.equal(ok('SELECT count(*) FROM recruitment_applications WHERE notice_due IS NOT NULL'), '0')
  // 花子・次郎と、足した 230 人
  assert.equal(notices.map((n) => n.replace('RECRUIT_DECIDED ', '').split('・').length).reduce((a, b) => a + b, 0), 232)
})

test('募集を出す・編集する: 二重に出ない。応募した人がいれば、人数と締め切りだけを変えられる', { skip }, async () => {
  const key = { 'Idempotency-Key': '11111111-1111-4111-8111-111111111111' }
  const [a, b] = [await actions.post(P.管理者, NEW, ORG, key), await actions.post(P.管理者, NEW, ORG, key)]
  assert.deepEqual([a.status, b.body.id], [200, a.body.id])
  const job = a.body.id as string
  const wrong = await actions.post(P.管理者, { ...NEW, payment: '', capacity: 0 })
  assert.deepEqual([wrong.status, wrong.body.code, wrong.body.fields], [400, 'INVALID', ['capacity', 'payment']])
  assert.equal((await actions.change(P.管理者, { recruitment: { ...NEW, title: '会場の案内' } }, job)).status, 200)
  assert.equal(((await actions.job(P.メンバー, job)).body.recruitment as { title: string }).title, '会場の案内')
  await actions.apply(P.三郎, job)
  const edit = async (change: object) => { const r = await actions.change(P.管理者, change, job); return r.body.code ?? r.status }
  assert.equal(await edit({ recruitment: { ...NEW, title: '別の手伝い' } }), 'HAS_APPLICANTS')
  assert.equal(await edit({ recruitment: { ...NEW, title: '会場の案内', capacity: 9, applyBy: day(16) } }), 200)
  // 団体の番号・状態は、編集では変えられない
  assert.equal(await edit({ recruitment: { ...NEW, title: '会場の案内', organization_id: OTHER_ORG, status: 'CANCELLED' } }), 200)
  assert.equal(ok(`SELECT organization_id || status FROM recruitments WHERE id = '${job}'`), `${ORG}OPEN`)
  assert.deepEqual([await edit({ action: 'CLOSE' }), (await actions.apply(P.花子, job)).body.code, await edit({ action: 'REOPEN' }), (await actions.apply(P.花子, job)).status], [200, 'CLOSED', 200, 200])
})

test('回数の上限: 募集は 1 団体 1 日 10 件、応募は 1 人 1 日 20 件', { skip }, async () => {
  const statuses: number[] = []
  for (let n = 0; n < 11; n++) statuses.push((await actions.post(P.管理者, { ...NEW, title: `手伝い ${n}` })).status)
  assert.deepEqual(statuses, [...Array(10).fill(200), 429])
  const applied: number[] = []
  for (let n = 0; n < 21; n++) {
    applied.push((await actions.apply(P.三郎, JOB)).status)
    ok(`UPDATE recruitment_applications SET status = 'WITHDRAWN', shared_name = NULL WHERE user_id = '${P.三郎}'`)
  }
  assert.deepEqual(applied, [...Array(20).fill(200), 429])
})

// ---------------------------------------------------------------------------
// 4. 参加が決まったあと。次郎(confirmed)の手伝いの日を当日にして見る
// ---------------------------------------------------------------------------
const onTheDay = () => ok(`UPDATE recruitments SET apply_by = ${today}, held_on = ${today} WHERE id = '${JOB_B}'`)
type Talk = { open: boolean; name: string | null; messages: { id: string; own: boolean; mine: boolean; content: string }[] }
const talk = async (u: string, a = confirmed) => (await actions.read(u, a)).body as unknown as Talk
const SECRET = '倉庫の鍵は 1234 です'

test('やりとり・確定 × 人の総当たり: 読み書きできるのは、応募した本人と、募集した団体の今のメンバーだけ。運営も読めない', { skip }, async () => {
  const table: Record<string, [string | null, number[]]> = {
    //                       読む 送る 確定 個人の一覧 団体の一覧
    応募した本人: [P.次郎, [200, 200, 404, 200, 404]],
    ほかの応募者: [P.花子, [404, 404, 404, 200, 404]],
    ほかの支え手: [P.三郎, [404, 404, 404, 200, 404]],
    管理者: [P.管理者, [200, 200, 200, 200, 200]],
    メンバー: [P.メンバー, [200, 200, 200, 200, 200]],
    脱退した人: [P.脱退した人, [404, 404, 404, 200, 404]],
    他団体の管理者: [P.他団体の管理者, [404, 404, 404, 200, 404]],
    契約だけの団体の人: [P.契約だけの団体の人, [404, 404, 404, 200, 404]],
    相談者: [P.相談者, [404, 404, 404, 200, 404]],
    運営: [P.運営, [403, 403, 403, 403, 403]],
    ログインしていない人: [null, Array(5).fill(401)],
  }
  const reads: string[] = []
  for (const [who, [user, expected]] of Object.entries(table)) {
    reset()
    onTheDay()
    assert.equal((await actions.send(P.次郎, SECRET)).status, 200)
    const answers = { 読む: await actions.read(user), 個人の一覧: await actions.talks(user), 団体の一覧: await actions.talks(user, `org:${ORG}`), 送る: await actions.send(user), 確定: await actions.decide(user, confirmed, 'ATTENDED') }
    assert.deepEqual([answers.読む, answers.送る, answers.確定, answers.個人の一覧, answers.団体の一覧].map((a) => a.status), expected, who)
    for (const [name, a] of Object.entries(answers)) {
      if (a.text.includes(SECRET)) reads.push(`${who} ${name}`)
      assert.doesNotMatch(a.text, new RegExp(`${Object.values(P).join('|')}|sender|auth_user_id|よびな`), `${who} ${name}`)
    }
    await runAfter()
  }
  assert.deepEqual(reads, ['応募した本人 読む', '応募した本人 個人の一覧', '管理者 読む', '管理者 団体の一覧', 'メンバー 読む', 'メンバー 団体の一覧'])
  // ほかの API の答えには、やりとりの中身が出ない。運営の画面にも
  for (const a of [actions.job(P.管理者), actions.team(P.管理者), actions.application(P.次郎, confirmed), actions.mine(P.次郎), actions.watch(P.運営), actions.records(P.次郎)]) assert.ok(!(await a).text.includes(SECRET))
  // 自分の団体の番号に、よその応募は付けられない。形の違う番号・ない番号も 404
  assert.deepEqual([(await actions.decide(P.他団体の管理者, confirmed, 'ATTENDED', JOB_B, OTHER_ORG)).status, (await actions.read(P.次郎, 'x')).status, (await actions.read(P.管理者, id(99))).status, (await actions.talks(P.管理者, 'org:x')).status, (await actions.talks(P.管理者, '')).status], [404, 404, 404, 404, 404])
})

test('やりとり: どちらの側が書いたかと自分の文かだけが分かり、団体のだれが書いたかは応募した人に見えない。二重に送っても 1 通', { skip }, async () => {
  const key = { 'Idempotency-Key': '22222222-2222-4222-8222-222222222222' }
  const [a, b] = [await actions.send(P.次郎, '当日の持ち物を教えてください', confirmed, key), await actions.send(P.次郎, '当日の持ち物を教えてください', confirmed, key)]
  assert.equal(a.body.id, b.body.id)
  await actions.send(P.管理者, '軍手をお願いします\r\n駐車場はありません\u0000')
  await actions.send(P.メンバー, 'お待ちしています')
  const shape = (d: Talk) => [d.open, d.name, ...d.messages.map((m) => [m.own, m.mine, m.content])]
  assert.deepEqual(shape(await talk(P.次郎)), [true, '見本くらしの相談室', [true, true, '当日の持ち物を教えてください'], [false, false, '軍手をお願いします\n駐車場はありません'], [false, false, 'お待ちしています']])
  assert.deepEqual(shape(await talk(P.管理者)), [true, NAME.次郎, [false, false, '当日の持ち物を教えてください'], [true, true, '軍手をお願いします\n駐車場はありません'], [true, false, 'お待ちしています']])
  // 空・長すぎる・文でない
  for (const wrong of ['', '  ', 'あ'.repeat(2001), null, 3]) assert.equal((await actions.send(P.次郎, wrong)).status, 400)
  assert.equal((await actions.send(P.次郎, 'あ'.repeat(2000))).status, 200)
  // 新しい分だけを読む
  assert.equal(((await actions.read(P.次郎, confirmed, `?after=${encodeURIComponent('2099-01-01T00:00:00Z')}`)).body as unknown as Talk).messages.length, 0)
  // 一覧は最後の 1 通だけ。相手が書いたままなら、返す番の印が付く
  const [mine] = (await actions.talks(P.次郎)).body.talks as { name: string; waiting: boolean; last: { preview: string; own: boolean; mine: boolean } }[]
  assert.deepEqual([mine.name, mine.waiting, mine.last.own, mine.last.mine, [...mine.last.preview].length], ['見本くらしの相談室', false, true, true, 61])
  assert.deepEqual(((await actions.talks(P.メンバー, `org:${ORG}`)).body.talks as { name: string; waiting: boolean }[]).map((x) => [x.name, x.waiting]), [[NAME.次郎, true]])
  assert.deepEqual((await actions.talks(P.花子)).body, { talks: [] })
  // 団体のほかのメンバーが書いた文を、「あなた」と出さないように分ける。応募した人には、どちらも相手の文
  await actions.send(P.メンバー, '当日お会いしましょう')
  const last = async (user: string, face: string) => ((await actions.talks(user, face)).body.talks as { last: { own: boolean; mine: boolean } }[]).map((x) => [x.last.own, x.last.mine])
  assert.deepEqual([await last(P.メンバー, `org:${ORG}`), await last(P.管理者, `org:${ORG}`), await last(P.次郎, 'individual')], [[[true, true]], [[true, false]], [[false, false]]])
})

test('やりとりの知らせ: 相手の側にだけ、中身と名前を渡さずに送る。団体は、募集を出した人とこのやりとりに書いた人', { skip }, async () => {
  const toTeam = `/support/org/${ORG}/recruitments/${JOB_B}/applications/${confirmed}`
  const after = async (u: string) => { notices = []; assert.equal((await actions.send(u, SECRET)).status, 200); await runAfter(); return notices }
  assert.deepEqual(await after(P.次郎), [`RECRUIT_MESSAGE 管理者 ${toTeam}`])
  assert.deepEqual(await after(P.メンバー), [`RECRUIT_MESSAGE 次郎 /support/applications/${confirmed}`])
  assert.deepEqual(await after(P.次郎), [`RECRUIT_MESSAGE メンバー・管理者 ${toTeam}`])
  // 書いた人が団体を抜けていれば送らない。だれもいなければ管理者に送る
  ok(`UPDATE recruitments SET created_by_user_id = '${P.脱退した人}'; UPDATE organization_memberships SET status = 'LEFT', left_at = now() WHERE organization_id = '${ORG}' AND user_id = '${P.メンバー}'`)
  assert.deepEqual(await after(P.次郎), [`RECRUIT_MESSAGE 管理者 ${toTeam}`])
  assert.equal((await actions.read(P.メンバー)).status, 404)
})

test('やりとりができるのは参加が決まってから。取り消し・来なかった・退会・団体の停止・片付けのあとは、書けないか、読めない', { skip }, async () => {
  const both = async (a = confirmed) => [(await actions.read(P.次郎, a)).status, (await actions.send(P.次郎, '文', a)).status, (await actions.read(P.メンバー, a)).status, (await actions.send(P.メンバー, '文', a)).status]
  // 返事の前・見送ったあと
  assert.deepEqual([(await actions.read(P.花子, waiting)).status, (await actions.send(P.花子, '文', waiting)).status, (await actions.read(P.メンバー, waiting)).status, (await actions.send(P.メンバー, '文', waiting)).status], [404, 404, 404, 404])
  await actions.decide(P.メンバー, waiting, 'DECLINE')
  assert.deepEqual([(await actions.read(P.花子, waiting)).status, (await actions.read(P.メンバー, waiting)).status], [404, 404])
  const cases: [string, () => unknown, number[]][] = [
    ['本人が参加を取り消した', () => actions.leave(P.次郎, confirmed, 'CANCEL'), [200, 409, 200, 409]],
    ['団体が参加を取り消した', () => actions.decide(P.メンバー, confirmed, 'CANCEL'), [200, 409, 200, 409]],
    ['来てくれた', () => actions.decide(P.メンバー, confirmed, 'ATTENDED'), [200, 200, 200, 200]],
    ['来なかった', () => actions.decide(P.メンバー, confirmed, 'ABSENT'), [200, 409, 200, 409]],
    ['団体が止まった', () => ok(`UPDATE recruitments SET apply_by = ${today} - 3, held_on = ${today} - 2 WHERE id = '${JOB_B}'; UPDATE organizations SET vetting_status = 'SUSPENDED' WHERE id = '${ORG}'`), [200, 409, 403, 403]],
    ['利用を止められた', () => ok(`UPDATE users SET is_suspended = true WHERE id = '${P.次郎}'`), [403, 403, 200, 409]],
    ['退会した', () => ok(`SELECT withdraw_person('${P.次郎}')`), [403, 403, 404, 404]],
    ['規約に同意し直していない', () => ok(`DELETE FROM user_consents WHERE user_id = '${P.次郎}' AND document = 'SUPPORTER_TERMS'`), [200, 403, 200, 200]],
    ['90 日の片付けのあと', () => ok(`UPDATE recruitments SET apply_by = ${today} - 90, held_on = ${today} - 90 WHERE id = '${JOB_B}'; SELECT erase_finished_recruitments()`), [404, 404, 404, 404]],
  ]
  for (const [name, change, expected] of cases) {
    reset()
    onTheDay()
    await actions.send(P.次郎, SECRET)
    await change()
    assert.deepEqual(await both(), expected, name)
    if (expected[0] === 200) assert.equal((await talk(P.次郎)).open, expected[1] === 200 || expected[1] === 403, name)
  }
})

test('やりとりの上限: 1 人 1 時間 60 通。同じ文の送り直しは、上限でも断らない', { skip }, async () => {
  const key = { 'Idempotency-Key': '33333333-3333-4333-8333-333333333333' }
  const first = await actions.send(P.次郎, '最初の文', confirmed, key)
  ok(`UPDATE rate_limit_hits SET hits = 60 WHERE bucket = 'recruit-message'`)
  assert.deepEqual([(await actions.send(P.次郎, '次の文')).body.code, (await actions.send(P.次郎, '最初の文', confirmed, key)).body.id, (await actions.send(P.管理者, '団体の文')).status], ['RATE_LIMIT', first.body.id, 200])
})

test('来てくれた・来なかったの確定: 本人の記録に 1 回だけ加わり、本人の画面に結果が出る。どちらも変えられない', { skip }, async () => {
  const early = await actions.decide(P.メンバー, confirmed, 'ATTENDED')
  assert.deepEqual([early.status, early.body.code, (await actions.job(P.メンバー)).body.canSettle], [409, 'NOT_YET', false])
  onTheDay()
  assert.deepEqual([(await actions.job(P.メンバー)).body.canSettle, ((await actions.team(P.メンバー)).body.recruitments as { id: string; unsettled: number }[]).find((r) => r.id === JOB_B)!.unsettled], [true, 1])
  const both = await Promise.all([actions.decide(P.メンバー, confirmed, 'ATTENDED'), actions.decide(P.管理者, confirmed, 'ATTENDED')])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal(db.helped(confirmed), `HELPED ${P.次郎}`)
  await runAfter()
  const again = await actions.decide(P.メンバー, confirmed, 'ABSENT')
  assert.deepEqual([again.body.code, again.body.status, (await actions.application(P.次郎, confirmed)).body.view], ['CHANGED', 'ATTENDED', 'ATTENDED'])
  // 返事をしていない人・見送った人は、確定できない
  assert.deepEqual([(await actions.decide(P.メンバー, waiting, 'ATTENDED')).body.code, db.helped(waiting)], ['CHANGED', ''])
  // 本人の記録。手伝いは回数に入り、解決に関わった相談の灯りにはならない
  const seen = (await actions.records(P.次郎)).body as { helped: number; summary: { resolvedCases: number }; lights: unknown[]; certificate: { helped: number; organizations: unknown[] } }
  assert.deepEqual([seen.helped, seen.summary.resolvedCases, seen.lights, seen.certificate.helped, seen.certificate.organizations], [1, 0, [], 1, []])
  assert.deepEqual((await call(P.次郎, 'me/record')).body, { hasRecord: true, token: null })
  assert.equal((await call(P.次郎, 'me/record/publication', 'PUT')).status, 200)
  // 運営が取り消すと、記録からも本人の応募の画面からも外れる
  db.rpc(`revoke_help_record('${confirmed}', '${P.運営}', '虚偽のため')`)
  const after = (await actions.records(P.次郎)).body as typeof seen
  assert.deepEqual([after.helped, after.lights, after.certificate, (await actions.application(P.次郎, confirmed)).body.view, ((await actions.mine(P.次郎)).body.applications as { view: string }[])[0].view], [0, [], null, 'REVOKED', 'REVOKED'])
  assert.equal(((await call(P.次郎, 'me/record')).body as { hasRecord: boolean }).hasRecord, false)
  // 来なかった
  reset()
  onTheDay()
  await actions.decide(P.メンバー, confirmed, 'ABSENT')
  assert.deepEqual([(await actions.application(P.次郎, confirmed)).body.view, db.helped(confirmed), (await actions.records(P.次郎)).body.helped], ['ABSENT', '', 0])
})

test('90 日の片付けのあと: 団体には応募した人の情報も写真も出ず、本人には結果だけが残る', { skip }, async () => {
  onTheDay()
  await actions.decide(P.メンバー, confirmed, 'ATTENDED')
  ok(`UPDATE recruitments SET apply_by = ${today} - 90, held_on = ${today} - 90 WHERE id = '${JOB_B}'`)
  assert.equal(await photo(P.管理者, confirmed), 200)
  const { eraseFinishedRecruitments } = (await import('../../src/lib/server/recruitmentCleanup')) as typeof import('../../src/lib/server/recruitmentCleanup')
  assert.deepEqual([await eraseFinishedRecruitments(), await eraseFinishedRecruitments()], [1, 0])
  const { body, text } = await actions.job(P.管理者)
  assert.deepEqual([body.applicants, body.erased, (body.recruitment as { taken: number }).taken, await photo(P.管理者, confirmed), await photo(P.管理者)], [[], true, 1, 404, 404])
  assert.doesNotMatch(text, /本名/)
  const own = (await actions.application(P.次郎, confirmed)).body
  assert.deepEqual([own.view, own.erased, own.talk, (own.shared as { name: null }).name, (await actions.records(P.次郎)).body.helped], ['ATTENDED', true, false, null, 1])
  // 返事をしないまま終わった応募は、消えたあとも確定できない
  assert.equal((await actions.decide(P.メンバー, waiting, 'ATTENDED')).status, 409)
})

test('自分の手伝いは、あとで団体のメンバーになっても、自分では確定できない。応募のときとは別の理由を返す', { skip }, async () => {
  onTheDay()
  ok(`INSERT INTO organization_memberships (organization_id, user_id, role, status) VALUES ('${ORG}', '${P.次郎}', 'MEMBER', 'ACTIVE')`)
  const own = await actions.decide(P.次郎, confirmed, 'ATTENDED')
  assert.deepEqual([own.status, own.body.code, db.helped(confirmed)], [403, 'OWN_APPLICATION', ''])
  assert.equal((await actions.decide(P.メンバー, confirmed, 'ATTENDED')).status, 200)
})

test('確定が残っている知らせ: 募集を出した人に 1 度だけ。いなければ管理者全員。応募の知らせと同じく、連絡先のメールにも送る。入口が閉じていれば送らず、開けたあとに送る', { skip }, async () => {
  const { sendSettleReminders } = (await import('../../src/lib/server/recruitmentNotices')) as typeof import('../../src/lib/server/recruitmentNotices')
  const past = (n: number, author = P.メンバー) => ok(`UPDATE recruitments SET apply_by = ${today} - ${n}, held_on = ${today} - ${n}, created_by_user_id = '${author}' WHERE id = '${JOB_B}'`)
  const page = `/support/org/${ORG}/recruitments/${JOB_B}`
  past(2)
  assert.deepEqual([await sendSettleReminders(), notices], [0, []])
  past(3)
  process.env.RECRUITMENTS_OPEN = ''
  assert.deepEqual([await sendSettleReminders(), notices], [0, []])
  process.env.RECRUITMENTS_OPEN = 'true'
  assert.deepEqual([await sendSettleReminders(), await sendSettleReminders(), notices], [1, 0, [`RECRUIT_SETTLE メンバー +連絡先 ${page}`]])
  // 知らせたあとも、確定はそのままできる
  assert.equal((await actions.decide(P.メンバー, confirmed, 'ATTENDED')).status, 200)
  reset()
  past(5, P.脱退した人)
  assert.deepEqual([await sendSettleReminders(), notices], [1, [`RECRUIT_SETTLE 管理者 +連絡先 ${page}`]])
})

test('入口を閉じたあと: 応募した本人は、自分の応募とやりとりを見て、取り下げと参加の取り消しができる。書くこと・応募すること・団体の側・運営は通さない', { skip }, async () => {
  await actions.send(P.次郎, SECRET)
  // 規約に同意し直していない人でも同じ
  ok(`DELETE FROM user_consents WHERE user_id = '${P.花子}'`)
  process.env.RECRUITMENTS_OPEN = ''
  for (const [user, app] of [[P.花子, waiting], [P.次郎, confirmed]]) {
    const [list, one] = [await actions.mine(user), await actions.application(user, app)]
    assert.deepEqual([list.status, (list.body.applications as { id: string }[]).map((a) => a.id), one.status, (one.body.shared as { name: string }).name], [200, [app], 200, user === P.花子 ? NAME.花子 : NAME.次郎])
  }
  // やりとりは読めるが、書く欄は出ない
  const read = await talk(P.次郎)
  assert.deepEqual([read.open, read.messages.map((m) => m.content), ((await actions.talks(P.次郎)).body.talks as unknown[]).length], [false, [SECRET], 1])
  // 応募が 0 件の人には何も返らず、ほかの人の応募にも届かない
  assert.deepEqual([(await actions.mine(P.三郎)).body, (await actions.talks(P.三郎)).body, (await actions.application(P.三郎, confirmed)).status, (await actions.leave(P.三郎, confirmed, 'CANCEL')).status], [{ applications: [] }, { talks: [] }, 404, 404])
  const [others, missing] = [await actions.read(P.三郎), await actions.read(P.三郎, id(99))]
  assert.deepEqual([others.status, others.text], [missing.status, missing.text])
  const refused = [actions.find(P.三郎), actions.open(P.三郎), actions.apply(P.三郎), actions.send(P.次郎), actions.team(P.管理者), actions.post(P.管理者), actions.job(P.管理者), actions.change(P.管理者), actions.decide(P.管理者, confirmed, 'ATTENDED'), actions.read(P.管理者), actions.send(P.管理者), actions.talks(P.管理者, `org:${ORG}`), actions.watch(P.運営), actions.stop(P.運営), actions.read(P.三郎)]
  for (const a of refused) assert.deepEqual([(await a).status, (await a).body.code], [403, 'RECRUITMENTS_CLOSED'])
  assert.equal(await photo(P.管理者), 403)
  // 取り下げと、参加の取り消し
  assert.deepEqual([(await actions.leave(P.花子)).status, (await actions.leave(P.次郎, confirmed, 'CANCEL')).status, db.state(waiting), db.state(confirmed)], [200, 200, 'WITHDRAWN', 'CANCELLED PERSON'])
})
