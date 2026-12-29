// 「わたしの社会貢献」の返事と、見せ終えた印(migrations/v2_53)を、すべての移行を流した使い捨ての Postgres と、本物の API で確かめる。実行: npm run test:units
//   1. 届いた分は 1 回だけ見せる。見ているあいだに届いた分は、次に見せる 2. 印は、本人の分だけが、前にだけ進む
//   3. 退会した相談・機微・18歳未満の番号・言葉・日付・相談の番号が、返事に入らない 4. 移行の前でも画面が止まらない
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { recruitmentDb, id, P } from './recruitmentFixture'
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
type Body = { lights: { key: string; at: string | null; codes: string[]; words: string[]; thanked: boolean; withheld: boolean }[]; unseen: { keys: string[]; thanksKeys: string[]; until: number | null }; certificate: { resolvedCases: number; thanks: number; indicators: { code: string; count: number }[] }; summary: { resolvedCases: number; thanks: number; byIndicator: Record<string, number> } }
const get = async (): Promise<Body> => {
  const r = await callApi('support/contributions', 'GET')
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body as Body
}
const post = async (body: unknown) => (await callApi('support/contributions/seen', 'POST', { json: body })).status
const mark = (user: string = P.花子) => ok(`SELECT contributions_seen_at FROM users WHERE id = '${user}'`)
const NONE = { keys: [], thanksKeys: [], until: null }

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
  const text = JSON.stringify(body.lights) + JSON.stringify(body.unseen) + JSON.stringify(body.summary)
  for (const secret of [...Object.values(CASE), 'S-', '2.1.1', '8.5.2', '6.1.1', ...['02', '03', '04', '05', '06', '08'].map((d) => `2026-09-${d}`)]) assert.ok(!text.includes(secret), secret)
  // 証明書と公開ページの中身は、前のまま(件数は同じ。相談者が退会した相談の指標は、数に残る)
  assert.deepEqual([body.certificate.resolvedCases, body.certificate.thanks, body.certificate.indicators], [5, 3, [{ code: '2.1.1', count: 1 }, { code: '4.4.1', count: 1 }]])
})

test('届いた分は 1 回だけ見せる。見ているあいだに届いた分と、あとから届いた「ありがとう」は、次に見せる', { skip }, async () => {
  assert.deepEqual((await get()).unseen, NONE)
  add(record(CASE.新しい, 'RESOLVED', "'2026-12-20T03:00:00.000001Z'", '{1.1.1}'), record(CASE.新しい, 'THANKS', "'2026-12-20T03:00:00.000002Z'"))
  const { unseen } = await get()
  assert.deepEqual(unseen, { keys: ['6'], thanksKeys: ['6'], until: 10 })
  // 見ているあいだに、前の相談へ「ありがとう」が届く
  add(record(CASE.ふつう, 'THANKS', "'2026-12-20T03:00:00.000003Z'"))
  assert.equal(await post({ until: unseen.until }), 200)
  const next = await get()
  assert.deepEqual([next.unseen, next.lights.length], [{ keys: [], thanksKeys: ['1'], until: 11 }, 6])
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
  // 流した時刻までの分は、流したあとも見せない
  db.migrate('v2_53_contributions_seen.sql')
  assert.deepEqual((await get()).unseen, NONE)
  add(record(CASE.ふつう, 'THANKS', "now() + interval '1 second'"))
  assert.deepEqual((await get()).unseen.thanksKeys, ['1'])
})
