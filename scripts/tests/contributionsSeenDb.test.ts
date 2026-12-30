// 「わたしの社会貢献」の返事と、見せ終えた印(migrations/v2_53)を、すべての移行を流した使い捨ての Postgres と、本物の API で確かめる。実行: npm run test:units
//   1. 届いた分は 1 回だけ見せる。見ているあいだに届いた分は、次に見せる 2. 印は、本人の分だけが、前にだけ進む
//   3. 退会した相談・機微・18歳未満の番号・言葉・日付・相談の番号が、返事に入らない。返事の中の引き算でも、伏せた中身と理由が分からない 4. 移行の前でも画面が止まらない
//   5. 「ありがとう」を受け取る人(いま受け持っている人)にも、解決の記録が付く
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { recruitmentDb, id, ORG, P } from './recruitmentFixture'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'
import { undoContributionsSeen } from './recruitmentUndo'

const db = recruitmentDb('contributionsSeenDb', 55464)
const { skip, ok } = db
let me: string = P.花子
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ appUser: { id: me }, aal: 'aal2', consents: { terms: true, supporter: true } }) },
  '@/lib/faces': { loadFaces: async () => ({ organizations: [], individual: { status: 'ACTIVE' } }), canSupportNow: async () => true },
  '@/lib/server/caseAccess': {}, '@/lib/server/supportCases': {},
})

const CASE = { ふつう: id(301), 退会: id(302), 機微: id(303), 未成年: id(304), 未確認: id(305), 新しい: id(306), ほかの人: id(307) }
const record = (caseId: string, kind: 'RESOLVED' | 'THANKS', at: string, codes = '{}', user: string = P.花子) => `('${user}', '${caseId}', '${kind}', '${codes}', ${at})`
const add = (...rows: string[]) => ok(`INSERT INTO contributions (user_id, case_id, kind, indicator_codes, created_at) VALUES ${rows.join(', ')}`)
type Body = { lights: { key: string; at: string | null; codes: string[]; words: string[]; thanked: boolean; withheld: boolean }[]; unseen: { keys: string[]; thanksKeys: string[]; loose: { words: string[] }[]; until: number | null }; thanksWords: Record<string, number>; certificate: { resolvedCases: number; thanks: number; indicators: { code: string; count: number }[] }; summary: { resolvedCases: number; thanks: number; byIndicator: Record<string, number> } }
const get = async (): Promise<Body> => {
  const r = await callApi('support/contributions', 'GET')
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body as Body
}
const post = async (body: unknown) => (await callApi('support/contributions/seen', 'POST', { json: body })).status
const mark = (user: string = P.花子) => ok(`SELECT contributions_seen_at FROM users WHERE id = '${user}'`)
const NONE = { keys: [], thanksKeys: [], loose: [], until: null }

before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  me = P.花子
  db.people()
  ok(`INSERT INTO cases (id, title, description_free, owner_user_id, status, display_id, subject_type, is_sensitive, is_minor) VALUES
      ${Object.entries(CASE).map(([name, c], i) => `('${c}', '題', '本文', '${P.相談者}', 'RESOLVED', 'S-${i}', 'PERSON', ${name === '機微'}, ${name === '未成年'})`).join(', ')};
    UPDATE cases SET consultee_withdrawn_at = now() WHERE id = '${CASE.退会}';
    UPDATE users SET contributions_seen_at = '2026-10-01T00:00:00Z' WHERE id IN ('${P.花子}', '${P.次郎}')`)
  add(record(CASE.ふつう, 'RESOLVED', "'2026-09-01T03:00:00.123456Z'", '{4.4.1}'), record(CASE.退会, 'RESOLVED', "'2026-09-02T03:00:00Z'", '{2.1.1}'), record(CASE.退会, 'THANKS', "'2026-09-03T03:00:00Z'"),
    record(CASE.機微, 'RESOLVED', "'2026-09-04T03:00:00Z'", '{8.5.2}'), record(CASE.機微, 'THANKS', "'2026-09-05T03:00:00Z'"), record(CASE.未成年, 'RESOLVED', "'2026-09-06T03:00:00Z'", '{6.1.1}'),
    record(CASE.未確認, 'RESOLVED', "'2026-09-07T03:00:00Z'"), record(CASE.未確認, 'THANKS', "'2026-09-08T03:00:00Z'"), record(CASE.ほかの人, 'RESOLVED', "'2026-12-01T03:00:00Z'", '{7.1.1}', P.次郎))
  ok(`INSERT INTO supporter_badges (case_id, supporter_user_id, badge_key, given_by_user_id) VALUES ${[CASE.退会, CASE.機微, CASE.未確認].map((c) => `('${c}', '${P.花子}', 'quick_response', '${P.相談者}')`).join(', ')}`)
})

test('伏せる相談の番号・言葉・日付・相談の番号が、返事のどこにも入らない', { skip }, async () => {
  const body = await get()
  const hidden = { at: null, codes: [], words: [], withheld: true }
  assert.deepEqual(body.lights.map(({ at, ...l }) => ({ ...l, at: at && at.slice(0, 10) })), [
    { key: '1', at: '2026-09-01', codes: ['4.4.1'], words: [], thanked: false, withheld: false },
    { key: '2', thanked: true, ...hidden }, { key: '3', thanked: true, ...hidden }, { key: '4', thanked: false, ...hidden },
    { key: '5', at: '2026-09-07', codes: [], words: ['quick_response'], thanked: true, withheld: false },
  ])
  assert.deepEqual([body.summary.resolvedCases, body.summary.thanks, body.summary.byIndicator], [5, 3, { '4.4.1': 1 }])
  // 証明書の期間(年月)のほかは、返事のすべてを見る
  const text = JSON.stringify(body)
  for (const secret of [...Object.values(CASE), 'S-', '2.1.1', '8.5.2', '6.1.1', ...['02', '03', '04', '05', '06', '08'].map((d) => `2026-09-${d}`)]) assert.ok(!text.includes(secret), secret)
  // 証明書も同じ。件数と「ありがとう」の回数は減らさない。言葉ごとの数には、伏せる相談の分を入れない
  assert.deepEqual([body.certificate.resolvedCases, body.certificate.thanks, body.certificate.indicators, body.thanksWords], [5, 3, [{ code: '4.4.1', count: 1 }], { quick_response: 1 }])
})

test('伏せた 1 件の困りごと・言葉・伏せた理由が、返事の中の引き算でも、公開ページとの差でも分からない', { skip }, async () => {
  const { findPublishedRecord } = (await import(join(process.cwd(), 'src/lib/server/recordPublications.ts'))) as { findPublishedRecord: (token: string) => Promise<Body['certificate'] | null> }
  const TOKEN = 'abcdefghijklmnopqrstuv'
  // 伏せる理由: [相談の印を付ける SQL, 付いた指標]。最後の 2 つは、機微の印がないまま、機微の指標がほかの指標と一緒に付いた相談
  const reasons: Record<string, [string, string]> = {
    退会: ['consultee_withdrawn_at = now()', '{2.1.1}'], '退会(指標なし)': ['consultee_withdrawn_at = now()', '{}'], 機微: ['is_sensitive = true', '{8.5.2,1.1.1}'], '18歳未満': ['is_minor = true', '{6.1.1}'],
    機微の指標: ['is_sensitive = false', '{16.2.1,1.1.1}'], 緊急の指標: ['is_sensitive = false', '{1.1.1,2.1.1,16.1.1}'],
  }
  const answers = new Map<string, string>()
  for (const [name, [flags, codes]] of Object.entries(reasons)) for (const word of ['very_satisfied', 'sincere_support']) {
    ok(`TRUNCATE contributions, supporter_badges, record_publications; UPDATE cases SET is_sensitive = false, is_minor = false, consultee_withdrawn_at = NULL; UPDATE cases SET ${flags} WHERE id = '${CASE.新しい}'`)
    add(record(CASE.ふつう, 'RESOLVED', "'2026-09-01T03:00:00Z'", '{4.4.1}'), record(CASE.未確認, 'RESOLVED', "'2026-09-02T03:00:00Z'", '{1.1.1}'), record(CASE.未確認, 'THANKS', "'2026-09-02T04:00:00Z'"),
      record(CASE.新しい, 'RESOLVED', "'2026-09-03T03:00:00Z'", codes), record(CASE.新しい, 'THANKS', "'2026-09-03T04:00:00Z'"))
    ok(`INSERT INTO supporter_badges (case_id, supporter_user_id, badge_key, given_by_user_id) VALUES ('${CASE.未確認}', '${P.花子}', 'quick_response', '${P.相談者}'), ('${CASE.新しい}', '${P.花子}', '${word}', '${P.相談者}');
      INSERT INTO record_publications (user_id, token) VALUES ('${P.花子}', '${TOKEN}')`)
    const body = await get()
    const page = (await findPublishedRecord(TOKEN))!
    const listed = (r: { indicators: { code: string; count: number }[] }) => Object.fromEntries(r.indicators.map((i) => [i.code, i.count]))
    // 画面・証明書・公開ページの指標ごとの数が同じなので、引いても何も残らない
    assert.deepEqual([body.summary.byIndicator, listed(body.certificate), listed(page), body.thanksWords], [...Array(3).fill({ '1.1.1': 1, '4.4.1': 1 }), { quick_response: 1 }], name)
    assert.deepEqual([body.summary, body.certificate, page].map((r) => [r.resolvedCases, r.thanks]), Array(3).fill([3, 2]), name)
    answers.set(`${name} ${word}`, JSON.stringify([body, page]))
  }
  // 理由・指標・言葉が違っても、返事は 1 文字も変わらない
  assert.equal(answers.size, 12)
  assert.equal(new Set(answers.values()).size, 1)
})

test('申し出た人と受け持つ人が違う団体: 解決すると、両方に記録が付く。解決のあとに受け持ちが替わった人には付かない', { skip }, async () => {
  const [C, OFFER] = [CASE.新しい, id(361)]
  const people = () => ok(`SELECT string_agg(kind || ' ' || user_id || ' ' || organization_id, ',' ORDER BY user_id, created_at) FROM contributions WHERE case_id = '${C}'`)
  ok(`UPDATE cases SET status = 'RESOLVED', resolved_at = now() WHERE id = '${C}';
    INSERT INTO offers (id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, created_by_user_id, message, status, accepted_order, accepted_at) VALUES ('${OFFER}', '${C}', 'ORGANIZATION', '${P.メンバー}', '${ORG}', '${P.管理者}', '手伝います', 'ACCEPTED', 1, now())`)
  ok(`SELECT record_case_resolution('${C}')`, 'service_role')
  const both = [P.管理者, P.メンバー].map((u) => `RESOLVED ${u} ${ORG}`).join(',')
  assert.equal(people(), both)
  ok(`INSERT INTO contributions (user_id, organization_id, case_id, kind) VALUES ('${P.メンバー}', '${ORG}', '${C}', 'THANKS'); INSERT INTO supporter_badges (case_id, supporter_user_id, supporter_organization_id, badge_key, given_by_user_id) VALUES ('${C}', '${P.メンバー}', '${ORG}', 'quick_response', '${P.相談者}');
    UPDATE users SET contributions_seen_at = '2026-10-01T00:00:00Z'`)
  me = P.メンバー
  const body = await get()
  assert.deepEqual([body.lights.map((l) => [l.thanked, l.words]), body.unseen], [[[true, ['quick_response']]], { keys: ['1'], thanksKeys: ['1'], loose: [], until: 2 }])
  // あとで受け持ちが替わり、運営が指標を確かめ直しても、新しく受け持った人(三郎)には記録が付かない
  ok(`DELETE FROM contributions WHERE kind = 'THANKS'; UPDATE offers SET supporter_user_id = '${P.三郎}' WHERE id = '${OFFER}'; SELECT record_case_resolution('${C}')`)
  assert.equal(people(), both)
})

test('前からある「ありがとう」だけの記録: 手紙だけを見せ、件数は増やさない。伏せる相談の言葉は出さない', { skip }, async () => {
  me = P.三郎
  ok(`UPDATE users SET contributions_seen_at = '2026-10-01T00:00:00Z' WHERE id = '${me}'; INSERT INTO case_indicators (case_id, indicator_code, status, source) VALUES ('${CASE.ほかの人}', '16.2.1', 'CONFIRMED', 'ADMIN'), ('${CASE.ふつう}', '4.4.1', 'CONFIRMED', 'ADMIN')`)
  const thanked = [CASE.ふつう, CASE.ほかの人, CASE.退会]
  add(...thanked.map((c, i) => record(c, 'THANKS', `'2026-12-0${i + 1}T03:00:00Z'`, '{}', me)))
  ok(`INSERT INTO supporter_badges (case_id, supporter_user_id, badge_key, given_by_user_id) VALUES ${thanked.map((c) => `('${c}', '${me}', 'quick_response', '${P.相談者}')`).join(', ')}`)
  const body = await get()
  assert.deepEqual([body.lights, body.summary.resolvedCases, body.summary.thanks, body.thanksWords], [[], 0, 3, { quick_response: 1 }])
  assert.deepEqual(body.unseen, { keys: [], thanksKeys: [], loose: [{ words: ['quick_response'] }, { words: [] }, { words: [] }], until: 3 })
  assert.equal(await post({ until: 3 }), 200)
  assert.deepEqual((await get()).unseen, NONE)
})

test('届いた分は 1 回だけ見せる。見ているあいだに届いた分と、あとから届いた「ありがとう」は、次に見せる', { skip }, async () => {
  assert.deepEqual((await get()).unseen, NONE)
  add(record(CASE.新しい, 'RESOLVED', "'2026-12-20T03:00:00.000001Z'", '{1.1.1}'), record(CASE.新しい, 'THANKS', "'2026-12-20T03:00:00.000002Z'"))
  const { unseen } = await get()
  assert.deepEqual(unseen, { keys: ['6'], thanksKeys: ['6'], loose: [], until: 10 })
  // 見ているあいだに、前の相談へ「ありがとう」が届く
  add(record(CASE.ふつう, 'THANKS', "'2026-12-20T03:00:00.000003Z'"))
  assert.equal(await post({ until: unseen.until }), 200)
  const next = await get()
  assert.deepEqual([next.unseen, next.lights.length], [{ keys: [], thanksKeys: ['1'], loose: [], until: 11 }, 6])
  assert.equal(await post({ until: 11 }), 200)
  assert.deepEqual((await get()).unseen, NONE)
})

test('印は、本人の分だけが前にだけ進む。未来の時刻・ほかの項目・記録の数を超える数は受け付けない', { skip }, async () => {
  add(record(CASE.新しい, 'RESOLVED', "'2026-12-20T03:00:00Z'"))
  assert.equal(await post({ until: 9 }), 200)
  const now = mark()
  assert.match(now, /2026-12-20/)
  // 古い所を送っても戻らない
  assert.equal(await post({ until: 1 }), 200)
  assert.equal(mark(), now)
  for (const wrong of [{ until: 10 }, { until: 0 }, { until: -1 }, { until: 1.5 }, { until: '2099-01-01T00:00:00Z' }, { until: null }, {}, null, { until: 9, user_id: P.次郎 }]) assert.equal(await post(wrong), 400, JSON.stringify(wrong))
  assert.equal(mark(), now)
  assert.match(mark(P.次郎), /2026-10-01/)
  // 記録のない人は、進める物がない
  me = P.三郎
  assert.equal(await post({ until: 1 }), 400)
})

test('移行の前(列がない)でも、記録の画面は開き、まだ見せていない分は空。印を進めても誤りにならない', { skip }, async () => {
  add(record(CASE.新しい, 'RESOLVED', "'2026-12-20T03:00:00Z'"))
  ok(undoContributionsSeen())
  const body = await get()
  assert.deepEqual([body.lights.length, body.unseen], [6, NONE])
  assert.equal(await post({ until: 9 }), 200)
  // 流した時刻までの分は、流したあとも見せない。退会している人には、時刻を入れない(流し直しても同じ)
  ok(`UPDATE users SET withdrawn_at = now() WHERE id = '${P.次郎}'`)
  for (let i = 0; i < 2; i++) {
    db.migrate('v2_53_contributions_seen.sql')
    assert.deepEqual([mark(P.次郎), mark() !== ''], ['', true])
  }
  assert.deepEqual((await get()).unseen, NONE)
  add(record(CASE.ふつう, 'THANKS', "now() + interval '1 second'"))
  assert.deepEqual((await get()).unseen.thanksKeys, ['1'])
})
