// 個人の支え手が、登録したあとで得意なことと地域を選び直す(PATCH /api/support/profile。支え手向け利用規約 第1条10項)。実行: npm run test:units
// 移行をすべて流した使い捨ての DB に、本物の API をつないで確かめる
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { recruitmentDb, today, P } from './recruitmentFixture'
import { callApi, stubModules, supabaseOn } from './apiOnPostgres'

const db = recruitmentDb('supporterProfileDb', 55456)
const { skip, ok } = db
let me = P.花子
let agreed = true
stubModules({
  'server-only': {},
  '@/lib/supabase/server': { supabaseAdmin: supabaseOn(db) },
  '@/lib/api/auth': { requireActiveAppUser: async () => ({ appUser: { id: me }, aal: 'aal2', consents: { supporter: agreed } }) },
})
before(() => { if (!skip) db.start() })
after(() => { if (!skip) db.stop() })
beforeEach(() => {
  if (skip) return
  db.people()
  me = P.花子
  agreed = true
})

const row = (user = P.花子) => JSON.parse(ok(`SELECT to_jsonb(p) - 'updated_at' FROM supporter_profiles p WHERE user_id = '${user}'`)) as Record<string, unknown>
const NEXT = { skillAreas: ['COMMUNITY:11', 'COMPANY:8'], country: 'JP', regionCode: 'JP-27' }
const patch = async (json: unknown) => { const r = await callApi('support/profile', 'PATCH', { json }); return [r.status, r.body.code ?? null] }

test('選び直すと、得意なことと地域だけが変わる。本名・電話番号の確認・自己紹介・同意の記録と、ほかの人の登録は変わらない', { skip }, async () => {
  const [then, other, consents] = [row(), row(P.次郎), ok('SELECT count(*) FROM user_consents')]
  assert.deepEqual(await patch(NEXT), [200, null])
  assert.deepEqual(row(), { ...then, skill_areas: ['COMPANY:8', 'COMMUNITY:11'], region_country: 'JP', region_code: 'JP-27' })
  assert.deepEqual([row(P.次郎), ok('SELECT count(*) FROM user_consents')], [other, consents])
  // 地域の一覧がない国では、地域が空でも保存できる
  assert.deepEqual(await patch({ ...NEXT, country: 'ES', regionCode: null }), [200, null])
  assert.deepEqual([row().region_country, row().region_code], ['ES', null])
})

test('個人の相談の分類は捨てる。得意なこと・日本の都道府県が空、国と合わない地域、ほかの項目が入った送信は断り、何も変えない', { skip }, async () => {
  assert.deepEqual(await patch({ ...NEXT, skillAreas: ['PERSON:1', 'COMPANY:8', 'COMPANY:99'] }), [200, null])
  assert.deepEqual(row().skill_areas, ['COMPANY:8'])
  const then = row()
  for (const [json, code] of [
    [{ ...NEXT, skillAreas: [] }, 'AREAS_REQUIRED'], [{ ...NEXT, skillAreas: ['PERSON:1'] }, 'AREAS_REQUIRED'], [{ ...NEXT, regionCode: null }, 'REGION_REQUIRED'],
    [{ ...NEXT, country: 'ES' }, 'INVALID'], [{ ...NEXT, country: 'XX', regionCode: null }, 'INVALID'], [{ skillAreas: NEXT.skillAreas }, 'INVALID'], [null, 'INVALID'],
    [{ ...NEXT, realName: '別の名前' }, 'INVALID'], [{ ...NEXT, phone_verified_at: '2026-01-01' }, 'INVALID'], [{ ...NEXT, status: 'ACTIVE' }, 'INVALID'],
  ] as const) assert.deepEqual(await patch(json), [400, code], JSON.stringify(json))
  assert.deepEqual(row(), then)
})

test('登録のない人・登録が止まっている人・18歳未満になった人・支え手向け規約に同意し直していない人は、選び直せない', { skip }, async () => {
  me = P.メンバー
  assert.deepEqual(await patch(NEXT), [403, 'NOT_YOUR_FACE'])
  me = P.花子
  const then = row()
  agreed = false
  assert.deepEqual(await patch(NEXT), [403, 'SUPPORTER_CONSENT_REQUIRED'])
  agreed = true
  ok(`UPDATE users SET age_years = 17, age_base_date = ${today} WHERE id = '${P.花子}'`)
  assert.deepEqual(await patch(NEXT), [403, 'UNDER_SUPPORTER_AGE'])
  ok(`UPDATE users SET age_years = 40 WHERE id = '${P.花子}'; UPDATE supporter_profiles SET status = 'SUSPENDED' WHERE user_id = '${P.花子}'`)
  assert.deepEqual(await patch(NEXT), [403, 'SUSPENDED'])
  assert.deepEqual(row(), { ...then, status: 'SUSPENDED' })
})
