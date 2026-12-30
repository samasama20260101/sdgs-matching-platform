// 社会貢献の記録の灯り(src/lib/domain/lights.ts・globe.ts・arrival.ts・people.ts と、動きの時計)。実行: npm run test:units
//   1. 伏せる中身の総当たり(退会 × 命や暴力など × 18歳未満 × 指標が未確認 × 「ありがとう」の有無)
//   2. まだ見せていない分と、見せ終えた印 3. 灯りの位置 4. 動きの長さ 5. 一覧・件数・公開ページ・証明の数の一致
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { arrivalOf, movingMs } from '../../src/lib/domain/arrival'
import { certificateRecord, publicRecord } from '../../src/lib/domain/contributionRecord'
import { DOT_COUNT, FRONT_LIGHTS, globeDots, globeLayout, lightAt, litDots, openedLayout, shortestTurn, turnTo } from '../../src/lib/domain/globe'
import { buildLights, countByIndicator, groupLights, seenAt, stampOf, type Light, type LightBadge } from '../../src/lib/domain/lights'
import { formatPeople, sourceKey } from '../../src/lib/domain/people'
import { countThanksWords, summarizeContributions } from '../../src/lib/domain/score'
import { shownCases } from '../../src/lib/domain/shownCases'
import { stampLines } from '../../src/lib/domain/stampDate'
import { WORLD_COUNTS } from '../../src/lib/constants/worldCounts.generated'
import { Ticker } from '../../src/lib/client/ticker'

type Row = Parameters<typeof buildLights>[0][number]
const PLACES = [[0, -0.07, 0.998], [0.425, -0.491, 0.761], [0.966, 0.087, -0.242], [-0.269, -0.435, -0.86]]
const at = (n: number) => new Date(Date.UTC(2026, 8, 1) + n * 86_400_000).toISOString()
const row = (caseId: string, n: number, o: Partial<Row> = {}): Row => ({ kind: 'RESOLVED', case_id: caseId, organization_id: null, indicator_codes: ['4.4.1'], created_at: at(n), ...o })
const thanks = (caseId: string, n: number, o: Partial<Row> = {}) => row(caseId, n, { kind: 'THANKS', indicator_codes: [], ...o })
const badge = (caseId: string, word: string, o: Partial<LightBadge> = {}): LightBadge => ({ case_id: caseId, supporter_user_id: 'me', supporter_organization_id: null, badge_key: word, ...o })
// API と同じく新しい順にして渡す
const build = (rows: Row[], shown: string[], badges: LightBadge[] = [], seen: string | null = null) => buildLights([...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)), new Set(shown), badges, 'me', seen)

test('伏せる中身の総当たり: 全部伏せる相談は、番号・言葉・日付を返さず、理由が違っても同じ形。未確認なだけなら、困りごとだけを出さない', () => {
  const bits = [false, true]
  const forms = new Set<string>()
  let tried = 0
  for (const withdrawn of bits) for (const sensitive of bits) for (const minor of bits) for (const unreadable of bits) for (const urgentCode of bits) for (const unchecked of bits) for (const thanked of bits) {
    if (urgentCode && unchecked) continue
    tried++
    const name = JSON.stringify({ withdrawn, sensitive, minor, unreadable, urgentCode, unchecked, thanked })
    const codes = unchecked ? [] : urgentCode ? ['16.2.1', '4.4.1'] : ['4.4.1']
    const rows = [...(thanked ? [thanks('c', 2)] : []), row('c', 1, { indicator_codes: codes })]
    const cases = unreadable ? [] : [{ id: 'c', is_sensitive: sensitive, is_minor: minor, consultee_withdrawn_at: withdrawn ? at(3) : null }]
    const shown = [...shownCases(rows, cases)]
    const { lights } = build(rows, shown, thanked ? [badge('c', 'very_satisfied')] : [])
    const all = withdrawn || sensitive || minor || unreadable || urgentCode
    // 証明書と公開ページの指標も、同じ答えで決まる
    assert.deepEqual(publicRecord(rows, new Set(shown)).indicators, all || unchecked ? [] : [{ code: '4.4.1', count: 1 }], name)
    assert.deepEqual(lights, [all
      ? { key: '1', at: null, codes: [], words: [], thanked, withheld: true }
      : { key: '1', at: at(1), codes, words: thanked ? lights[0].words : [], thanked, withheld: false }], name)
    if (all) forms.add(JSON.stringify(lights))
    else assert.equal(lights[0].words.length, thanked ? 1 : 0, name)
  }
  assert.equal(tried, 96)
  // 伏せた 1 件の返事は、「ありがとう」の有無の 2 通りしかない
  assert.equal(forms.size, 2)
})

test('中身を出してよい相談: 最新の行の指標で決める。印が読めない(null)相談と、指標の分からない相談は出さない', () => {
  const flags = (o = {}) => [{ id: 'c', is_sensitive: false, is_minor: false, consultee_withdrawn_at: null, ...o }]
  const fixed = row('c', 9, { kind: 'CORRECTION', indicator_codes: ['1.1.1'] })
  const first = row('c', 1, { indicator_codes: ['16.2.1'] })
  assert.deepEqual([shownCases([fixed, first], flags()).size, shownCases([{ ...first, created_at: at(10), kind: 'CORRECTION' }, fixed], flags()).size], [1, 0])
  for (const unknown of [{ is_sensitive: null }, { is_minor: null }]) assert.equal(shownCases([row('c', 1)], flags(unknown)).size, 0)
  const only = [thanks('c', 1)]
  assert.deepEqual([undefined, new Map([['c', []]]), new Map([['c', ['4.4.1']]]), new Map([['c', ['4.4.1', '16.2.1']]])].map((codes) => shownCases(only, flags(), codes).size), [0, 1, 1, 0])
})

test('運営が指標を確かめると、次から困りごとが出る。灯りの番号と色は変わらず、もう一度は流れない', () => {
  const rows = [row('a', 1, { indicator_codes: [] }), thanks('a', 2), row('b', 3)]
  const seen = at(5)
  const before = build(rows, ['a', 'b'], [], seen)
  const after = build([...rows, row('a', 9, { kind: 'CORRECTION', indicator_codes: ['1.1.1'] })], ['a', 'b'], [], seen)
  assert.deepEqual([before.lights[0].codes, after.lights[0].codes], [[], ['1.1.1']])
  assert.deepEqual([after.lights[0].key, after.lights[0].at, after.lights[0].thanked], ['1', at(1), true])
  assert.deepEqual(after.unseen, { keys: [], thanksKeys: [], until: null, loose: [] })
})

test('言葉は、自分(か、その時の所属)に贈られた分だけ', () => {
  const rows = [row('a', 1), thanks('a', 2), row('b', 3, { organization_id: 'o1' }), thanks('b', 4, { organization_id: 'o1' })]
  const badges = [badge('a', 'very_satisfied'), badge('a', 'quick_response', { supporter_user_id: 'other' }), badge('b', 'sincere_support', { supporter_user_id: null, supporter_organization_id: 'o1' }), badge('b', 'very_satisfied', { supporter_user_id: null, supporter_organization_id: 'o2' })]
  const { lights } = build(rows, ['a', 'b'], badges)
  const total = countThanksWords(rows, badges, 'me')
  const counted: Record<string, number> = {}
  for (const l of lights) for (const w of l.words) counted[w] = (counted[w] ?? 0) + 1
  assert.deepEqual(counted, total)
  assert.equal(lights[0].words.length, 1)
  assert.equal(lights[1].words.length, 1)
})

test('まだ見せていない分: 印より後の解決と「ありがとう」だけ。印が分からないときは空(過去の分が一度に流れない)', () => {
  const rows = [row('a', 1), thanks('a', 8), row('b', 6), thanks('b', 7), row('c', 9)]
  const all = ['a', 'b', 'c']
  assert.deepEqual(build(rows, all, [], at(5)).unseen, { keys: ['2', '3'], thanksKeys: ['1', '2'], until: 5, loose: [] })
  for (const none of [null, at(9), at(100)]) assert.deepEqual(build(rows, all, [], none).unseen, { keys: [], thanksKeys: [], until: null, loose: [] })
  // あとから届いた「ありがとう」だけなら、灯りの数は増えない
  assert.deepEqual(build([row('a', 1), thanks('a', 8)], all, [], at(5)).unseen, { keys: [], thanksKeys: ['1'], until: 2, loose: [] })
  // 時刻は、マイクロ秒まで比べる
  const close = [row('a', 1, { created_at: '2026-12-20T03:00:00.123456+00:00' }), row('b', 1, { created_at: '2026-12-20T03:00:00.123457+00:00' })]
  assert.deepEqual(build(close, all, [], '2026-12-20T03:00:00.123456+00:00').unseen.keys, ['2'])
  assert.deepEqual(['2026-12-20T12:00:00.5+09:00', '2026-12-20T03:00:00Z'].map(stampOf), ['2026-12-20T03:00:00.500000', '2026-12-20T03:00:00.000000'])
})

test('見せ終えた印: 数えた所までしか進まない。見ているあいだに届いた分は残る。多すぎる数・0・小数は受け付けない', () => {
  const rows = [row('a', 1), thanks('a', 2), row('b', 3), row('b', 4, { kind: 'CORRECTION' }), { ...row('x', 5), kind: 'HELPED', case_id: null } as Row]
  const { unseen } = build(rows, ['a', 'b'], [], at(0))
  assert.equal(unseen.until, 3)
  const later = [...rows, row('c', 6), thanks('b', 7)]
  const mark = seenAt(later, unseen.until!)!
  assert.equal(mark, at(3))
  assert.deepEqual(build(later, ['a', 'b', 'c'], [], mark).unseen, { keys: ['3'], thanksKeys: ['2'], until: 5, loose: [] })
  for (const wrong of [0, -1, 6, 1.5, NaN, Infinity]) assert.equal(seenAt(later, wrong), null, String(wrong))
})

test('灯りの位置: 件数が増えても、前の灯りは動かない。12 件までは、すべて手前にあり、重ならない', () => {
  const places = Array.from({ length: 200 }, (_, i) => lightAt(i, 0))
  for (const n of [1, 2, 3, 12, 13, 14, 60, 61, 200]) assert.deepEqual(Array.from({ length: n }, (_, i) => lightAt(i, 0)), places.slice(0, n))
  // 見本と同じ場所(ここが変わると、使っている人の灯りが動く)
  assert.deepEqual([0, 11, 12, 39].map((i) => Object.values(places[i]).map((v) => Number(v.toFixed(3)))), PLACES)
  for (let i = 0; i < FRONT_LIGHTS; i++) {
    assert.ok(places[i].z > 0.4, `${i} が手前にない`)
    for (let j = 0; j < i; j++) assert.ok(Math.hypot(places[i].x - places[j].x, places[i].y - places[j].y) * 146 > 24, `${j} と ${i} が近い`)
  }
  assert.ok(places.slice(12).some((p) => p.z < 0) && places.slice(12).some((p) => p.z > 0))
  // 12 件までは回さない。13 件からは、選んだ灯りが正面に来る
  assert.equal(turnTo(11, 12), 0)
  for (const i of [0, 5, 12, 39]) assert.ok(Math.abs(lightAt(i, turnTo(i, 40)).x) < 1e-9 && lightAt(i, turnTo(i, 40)).z > 0.7)
  assert.ok(Math.abs(shortestTurn(3, -3)) < 0.3 && Math.abs(shortestTurn(0, 20)) <= Math.PI)
})

test('地球の点: 1 つが 100 万人。光る順は毎回同じで、どの困りごとも点の数を超えない', () => {
  const { xyz, order } = globeDots()
  assert.equal(xyz.length, DOT_COUNT * 3)
  assert.equal(new Set(order).size, DOT_COUNT)
  for (const [code, w] of Object.entries(WORLD_COUNTS)) {
    assert.ok(litDots(w.value) > 0 && litDots(w.value) < DOT_COUNT, code)
    assert.ok(sourceKey(w.source), code)
  }
  assert.equal(litDots(0), 0)
})

test('地球の置き場所: どの幅でも、面からはみ出さない。横に開いた手紙と重ならない', () => {
  for (const [shape, w, h] of [['phone', 320, 250], ['phone', 360, 290], ['phone', 390, 316], ['phone', 767, 316], ['tablet', 768, 520], ['tablet', 1079, 520], ['desk', 660, 480], ['desk', 819, 656], ['desk', 920, 836], ['desk', 2040, 1376], ['deskEmpty', 1080, 480], ['deskEmpty', 1440, 836], ['public', 594, 656], ['public', 792, 836]] as const) {
    const { cx, cy, r } = globeLayout(shape, w, h)
    assert.ok(cx - r >= 0 && cx + r <= w && cy - r >= 0 && cy + r <= h, `${shape} ${w}x${h}`)
  }
  for (const [w, h] of [[660, 480], [819, 656], [920, 836], [2040, 1376]]) {
    const { left, width, globe } = openedLayout(w, h)
    assert.ok(globe.cx - globe.r >= 0 && globe.cx + globe.r < left && left + width <= w && globe.cy + globe.r <= h, `${w}x${h}`)
  }
})

const light = (key: string, thanked: boolean): Light => ({ key, at: at(1), codes: [], words: [], thanked, withheld: false })
test('届いたときの順番と長さ: 合計は 7 秒まで。飛ぶ先は、いちばん新しい解決', () => {
  const lights = Array.from({ length: 9 }, (_, i) => light(String(i + 1), i % 2 === 0))
  const of = (keys: string[], thanksKeys: string[]) => arrivalOf(lights, { keys, thanksKeys, loose: [], until: 1 })!
  assert.equal(arrivalOf(lights, { keys: [], thanksKeys: [], until: null, loose: [] }), null)
  assert.deepEqual([[], ['1'], ['1', '3'], ['1', '3', '5'], ['1', '3', '5', '7'], ['1', '3', '5', '7', '9']].map((k) => movingMs(of(['9'], k))), [3700, 6400, 6700, 7000, 7000, 7000])
  const mixed = of(['8', '9'], ['3', '9'])
  assert.deepEqual([mixed.letters, mixed.target, mixed.fresh, mixed.late], [[lights[2], lights[8]], 8, [7, 8], [2]])
  const late = of([], ['3', '1'])
  assert.deepEqual([late.letters, late.target, late.fresh, late.late], [[lights[0], lights[2]], 2, [], [0, 2]])
  // 灯りのない「ありがとう」だけなら、飛ぶ先がない。ほかに届いた物があれば、手紙を先に出し、最後の手紙の光が飛ぶ
  const loose = [{ words: ['quick_response' as const] }]
  const only = arrivalOf([], { keys: [], thanksKeys: [], loose, until: 1 })!
  assert.deepEqual([only, movingMs(only)], [{ letters: [{ at: null, words: ['quick_response'] }], target: -1, fresh: [], late: [] }, 4400])
  const both = arrivalOf(lights, { keys: ['9'], thanksKeys: ['9'], loose, until: 1 })!
  assert.deepEqual([both.letters.map((l) => l.words), both.target, movingMs(both)], [[['quick_response'], []], 8, 6700])
})

test('一覧の件数・灯りの数・公開ページ・証明の数が、同じ記録で食い違わない', () => {
  const rows = [row('a', 1), thanks('a', 2), row('b', 3, { indicator_codes: ['4.4.1', '8.5.2'] }), row('c', 4), row('d', 5, { indicator_codes: [] }), thanks('d', 6), row('e', 7, { indicator_codes: ['16.2.1'] })]
  const newest = [...rows].reverse()
  // c は機微か18歳未満の相談
  const open = shownCases(newest, ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, is_sensitive: id === 'c', is_minor: false, consultee_withdrawn_at: null })))
  assert.deepEqual([...open], ['a', 'b', 'd'])
  const { lights } = build(rows, [...open])
  const mine = summarizeContributions(newest, new Date(at(10)))
  const page = publicRecord(newest, open)
  const paper = certificateRecord(newest, open, new Map())!
  assert.deepEqual([lights.length, page.resolvedCases, paper.resolvedCases], Array(3).fill(mine.resolvedCases))
  assert.deepEqual([lights.filter((l) => l.thanked).length, page.thanks, paper.thanks], Array(3).fill(mine.thanks))
  assert.deepEqual(countByIndicator(lights), { '4.4.1': 2, '8.5.2': 1 })
  assert.deepEqual(Object.fromEntries(page.indicators.map((i) => [i.code, i.count])), countByIndicator(lights))
  assert.deepEqual(paper.indicators, page.indicators)
  const groups = groupLights(lights)
  assert.deepEqual(groups.map((g) => [g.code, g.count, g.lights.map((l) => l.key)]), [['4.4.1', 2, ['2', '1']], ['8.5.2', 1, ['2']], [null, 3, ['4']]])
})

test('人数の書き方と、消印の日付', () => {
  assert.deepEqual([846_653_342, 2_120_000_000, 100_000_000, 12_345, 0].map((n) => formatPeople(n, 'ja')), ['8億5,000万', '21億', '1億', '12,000', '0'])
  assert.deepEqual(['en', 'es'].map((l) => formatPeople(2_120_000_000, l)), ['2.1 billion', '2100 millones'])
  assert.deepEqual(['ja', 'en', 'es'].map((l) => stampLines('2026-12-31T15:30:00Z', l)), [['2027', '1.1'], ['2027', 'Jan 1'], ['2027', '1 ene']])
  assert.equal(stampLines(null, 'ja'), null)
})

test('動きの時計: 隠れているあいだは止まり、続きから動く。止まったら次のコマを予約しない', () => {
  let now = 0
  let queue: (() => void)[] = []
  const clock = { now: () => now, request: (f: () => void) => queue.push(f), cancel: () => { queue = [] } }
  const pass = (ms: number) => { now += ms; const run = queue; queue = []; run.forEach((f) => f()) }
  const ticker = new Ticker(clock)
  const seen: number[] = []
  let ended = 0
  ticker.play(1000, (t) => seen.push(t), () => { ended++ })
  pass(100)
  ticker.suspend('tab')
  pass(5000)
  assert.equal(queue.length, 0)
  ticker.suspend('offscreen')
  ticker.resume('tab')
  assert.equal(queue.length, 0)
  ticker.resume('offscreen')
  pass(200)
  assert.deepEqual(seen, [0, 100, 100, 300])
  ticker.finish()
  assert.deepEqual([seen.at(-1), ended, ticker.running, queue.length], [1000, 1, false, 0])
  // 終わりまで動いても、終えるのは 1 回だけ
  ticker.play(50, () => undefined, () => { ended++ })
  pass(60)
  pass(60)
  assert.deepEqual([ended, queue.length], [2, 0])
})
