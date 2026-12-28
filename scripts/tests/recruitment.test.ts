// 手伝いの募集と応募の決まり(#242)。実行: npm run test:units
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as r from '../../src/lib/domain/recruitment'
import { todayInTokyo } from '../../src/lib/domain/age'

const TODAY = '2026-12-29'
const INPUT = {
  title: ' 箱詰めの\n手伝い ', body: '1 階の倉庫です。\r\n動きやすい服で来てください。', dateKind: 'DAY', heldOn: '2027-01-17', startsAt: '10:00', endsAt: '12:30', capacity: 5, applyBy: '2027-01-10',
  regionCode: 'JP-13', place: '見本区民会館', remoteOk: false, payment: null, insurance: 'COVERED',
}
const wrong = (change: object, today = TODAY, kept?: { applyBy: string }) => {
  const p = r.parseRecruitment({ ...INPUT, ...change }, today, kept)
  return p.ok ? [] : p.fields
}

test('入力を整えて通す', () => {
  const p = r.parseRecruitment(INPUT, TODAY)
  assert.ok(p.ok)
  assert.deepEqual([p.value.title, p.value.body, p.value.payment], ['箱詰めの 手伝い', '1 階の倉庫です。\n動きやすい服で来てください。', null])
  // その日までの手伝いは、時間を持たない。離れた場所からできるなら、都道府県と場所は空でよい
  const remote = r.parseRecruitment({ ...INPUT, dateKind: 'UNTIL', remoteOk: true, regionCode: '', place: ' ', payment: '1 件 500円' }, TODAY)
  assert.ok(remote.ok)
  assert.deepEqual([remote.value.startsAt, remote.value.endsAt, remote.value.regionCode, remote.value.place, remote.value.payment], [null, null, null, null, '1 件 500円'])
})

test('足りない・範囲の外の入力は、どの欄かを返す', () => {
  const cases: [object, string[]][] = [
    [{ title: ' ' }, ['title']], [{ title: 'あ'.repeat(61) }, ['title']], [{ title: '𠮷'.repeat(60) }, []], [{ body: 'あ'.repeat(1001) }, ['body']], [{ body: 1 }, ['body']],
    [{ dateKind: 'WEEK' }, ['dateKind']], [{ heldOn: '2026-12-28' }, ['heldOn']], [{ heldOn: '2027-12-30' }, ['heldOn']], [{ heldOn: '2027-12-29' }, []], [{ heldOn: '2027-02-30' }, ['heldOn']], [{ heldOn: null }, ['heldOn']],
    [{ applyBy: '2027-01-17' }, []], [{ applyBy: '2027-01-18' }, ['applyBy']], [{ applyBy: '2026-12-28' }, ['applyBy']], [{ applyBy: TODAY, heldOn: TODAY }, []],
    [{ startsAt: null }, ['time']], [{ endsAt: '10:00' }, ['time']], [{ endsAt: '24:00' }, ['time']],
    [{ capacity: 0 }, ['capacity']], [{ capacity: 101 }, ['capacity']], [{ capacity: 1.5 }, ['capacity']], [{ capacity: '5' }, ['capacity']],
    [{ regionCode: null }, ['regionCode']], [{ regionCode: 'JP-48' }, ['regionCode']], [{ regionCode: 'US-CA', remoteOk: true }, ['regionCode']], [{ place: '' }, ['place']], [{ place: 'あ'.repeat(201), remoteOk: true }, ['place']],
    // 支払いがあるなら、内容と金額が要る。答えていないのも通さない(支え手向け利用規約 第5条の2 3項)
    [{ payment: '' }, ['payment']], [{ payment: undefined }, ['payment']], [{ insurance: undefined }, ['insurance']],
  ]
  for (const [change, fields] of cases) assert.deepEqual(wrong(change), fields, JSON.stringify(change))
  assert.equal(r.parseRecruitment(null, TODAY).ok, false)
  // 編集では、過ぎた締め切りを変えずに、ほかを直せる
  assert.deepEqual(wrong({}, '2027-01-12'), ['applyBy'])
  assert.deepEqual(wrong({}, '2027-01-12', { applyBy: '2027-01-10' }), [])
})

test('募集の今は、中止・終わり・締め切り・満員・募集中の順に決まる', () => {
  const base = { status: 'OPEN' as const, heldOn: '2027-01-17', applyBy: '2027-01-10', capacity: 2 }
  const phase = (change: object, taken = 0, today = TODAY) => r.recruitmentPhase({ ...base, ...change }, taken, today)
  assert.equal(phase({}), 'OPEN')
  // 締め切りの日の終わり(日本時間)まで応募できる
  assert.deepEqual([phase({}, 0, '2027-01-10'), phase({}, 0, '2027-01-11')], ['OPEN', 'CLOSED'])
  assert.deepEqual([todayInTokyo(new Date('2027-01-10T14:59:59Z')), todayInTokyo(new Date('2027-01-10T15:00:00Z'))], ['2027-01-10', '2027-01-11'])
  // 満員から 1 人減ると、また募集中になる
  assert.deepEqual([phase({}, 2), phase({}, 1)], ['FULL', 'OPEN'])
  assert.deepEqual([phase({ status: 'CLOSED' }, 2), phase({ status: 'CLOSED' }, 2, '2027-01-18'), phase({ status: 'CANCELLED' }, 2, '2027-01-18')], ['CLOSED', 'FINISHED', 'CANCELLED'])
  assert.equal(phase({}, 0, '2027-01-17'), 'CLOSED')
  assert.deepEqual([r.takenPlaces({ APPLIED: 4, CONFIRMED: 1, ATTENDED: 2, ABSENT: 1, CANCELLED: 9 }), r.waitingCount({ CONFIRMED: 1 })], [4, 0])
})

test('本人に見せる応募の今', () => {
  const open = { status: 'OPEN' as const, heldOn: '2027-01-17' }, stopped = { ...open, status: 'CANCELLED' as const }
  const view = (status: r.ApplicationStatus, cancelledBy: 'PERSON' | 'ORGANIZATION' | 'SYSTEM' | null = null, recruitment: typeof open | typeof stopped = open, today = TODAY) => r.applicationView({ status, cancelledBy }, recruitment, today)
  assert.deepEqual([view('APPLIED'), view('APPLIED', null, open, '2027-01-17'), view('APPLIED', null, open, '2027-01-18')], ['WAITING', 'WAITING', 'UNANSWERED'])
  assert.deepEqual([view('CONFIRMED'), view('DECLINED'), view('WITHDRAWN')], ['CONFIRMED', 'DECLINED', 'WITHDRAWN'])
  assert.deepEqual([view('CANCELLED', 'PERSON'), view('CANCELLED', 'ORGANIZATION'), view('CANCELLED', 'SYSTEM')], ['LEFT', 'REMOVED', 'ENDED'])
  assert.deepEqual([view('CANCELLED', 'ORGANIZATION', stopped), view('CANCELLED', 'SYSTEM', stopped), view('CANCELLED', 'PERSON', stopped)], ['STOPPED', 'STOPPED', 'LEFT'])
})

test('団体に見せるのは、返事を待つ人と決まった人。決まったあとに取り消しになった人は本名だけ', () => {
  const shown = (status: r.ApplicationStatus, decidedAt: string | null = null) => `${r.applicantShown({ status, decidedAt })} ${r.applicantPhotoShown(status)}`
  assert.deepEqual([shown('APPLIED'), shown('CONFIRMED', 'x'), shown('ATTENDED', 'x'), shown('ABSENT', 'x')], ['ALL true', 'ALL true', 'ALL true', 'ALL false'])
  assert.deepEqual([shown('CANCELLED', 'x'), shown('CANCELLED'), shown('DECLINED', 'x'), shown('WITHDRAWN')], ['NAME false', 'NONE false', 'NONE false', 'NONE false'])
})

test('得意なことに合うかは、社会課題が 1 つでも重なるかだけで見る', () => {
  assert.deepEqual([r.matchesSkills(['COMPANY:4', 'COMMUNITY:1'], ['COMMUNITY:1']), r.matchesSkills(['COMPANY:4'], ['COMMUNITY:4']), r.matchesSkills([], [])], [true, false, false])
})

test('DB の制約と、値の範囲が同じ', () => {
  const sql = readFileSync(join(process.cwd(), 'migrations/v2_45_recruitments.sql'), 'utf8')
  for (const [column, max] of [['title', r.RECRUITMENT_TITLE_MAX], ['body', r.RECRUITMENT_BODY_MAX], ['place', r.RECRUITMENT_PLACE_MAX], ['payment', r.RECRUITMENT_PAYMENT_MAX]]) assert.match(sql, new RegExp(`char_length\\(${column}\\) BETWEEN 1 AND ${max}\\b`))
  assert.match(sql, new RegExp(`capacity BETWEEN 1 AND ${r.RECRUITMENT_CAPACITY_MAX}\\)`))
  assert.match(sql, new RegExp(`char_length\\(shared_note\\) <= ${r.APPLICATION_NOTE_MAX}\\)`))
})

test('確定できる日: 日を決めた手伝いは当日から、期限までの手伝いはいつでも', () => {
  assert.deepEqual([['DAY', '2027-01-21'], ['DAY', '2027-01-20'], ['DAY', '2027-01-19'], ['UNTIL', '2027-02-01']].map(([dateKind, heldOn]) => r.canSettle({ dateKind: dateKind as 'DAY' | 'UNTIL', heldOn }, '2027-01-20')), [false, true, true, true])
})

test('やりとり: 参加が決まってから書け、取り消し・来なかったあとは読むだけ。返事の前・見送り・退会・片付けのあとはない', () => {
  const state = (status: r.ApplicationStatus, o: object = {}) => r.talkState({ status, decidedAt: '2027-01-01T00:00:00Z', withdrawn: false, erased: false, ...o })
  assert.deepEqual((['CONFIRMED', 'ATTENDED', 'ABSENT', 'CANCELLED', 'APPLIED', 'DECLINED', 'WITHDRAWN'] as const).map((s) => state(s)), ['OPEN', 'OPEN', 'READ', 'READ', 'NONE', 'NONE', 'NONE'])
  // 返事の前に取り消しになった応募には、やりとりがない
  assert.equal(state('CANCELLED', { decidedAt: null }), 'NONE')
  for (const s of ['CONFIRMED', 'ATTENDED', 'ABSENT', 'CANCELLED'] as const) assert.deepEqual([state(s, { withdrawn: true }), state(s, { erased: true })], ['NONE', 'NONE'])
})
