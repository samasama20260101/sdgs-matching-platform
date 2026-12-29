// 届けた相談への書き足し(#193)の決まり: 書き足せるか・字数と回数の上限・作り直しを待つか・書き足しを合わせた判定(下げない)。
// 提案の周りは何度も直しているので(#143・#149・#150・#152・#153・#160・#163・#173・#193)、再発防止に決まりを固定する。実行: npm run test:units
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ADDENDUM_MAX_CHARS, ADDENDUM_MAX_COUNT, OUTCOME_SEQ, addendumBlocker, addendumDate, isBlankText, outcomeNeedsCheck, sanitizeAddendum, suggestionsPending } from '../../src/lib/domain/caseAddenda'
import { EXTRA_MAX, caseBodyForAi, raiseWithAddendum, urgentCodes } from '../../src/lib/domain/intake'
import { raiseSensitivity } from '../../src/lib/domain/sensitivity'

// 上限: 1 回の字数は「いつから」「どうしたいか」と同じ。回数は 3。DB の CHECK も同じ数(migrations/v2_22)
assert.equal(ADDENDUM_MAX_CHARS, EXTRA_MAX)
assert.equal(ADDENDUM_MAX_CHARS, 500)
assert.equal(ADDENDUM_MAX_COUNT, 3)
const sql = readFileSync(join(process.cwd(), 'migrations/v2_22_case_addenda.sql'), 'utf8')
assert.ok(sql.includes(`CHECK (seq BETWEEN 1 AND ${ADDENDUM_MAX_COUNT})`), 'v2_22 の seq の上限が ADDENDUM_MAX_COUNT と違う')
assert.ok(sql.includes(`CHECK (char_length(body) BETWEEN 1 AND ${ADDENDUM_MAX_CHARS})`), 'v2_22 の字数の上限が ADDENDUM_MAX_CHARS と違う')
assert.ok(sql.includes('UNIQUE (case_id, seq)'))
// 解決のあとの経過は、同じ表の別の種類(v2_49)。seq を追記と分け、追記の回数の上限を変えない
const outcomes = readFileSync(join(process.cwd(), 'migrations/v2_49_case_outcomes.sql'), 'utf8')
assert.ok(outcomes.includes(`CHECK ((kind = 'ADDENDUM' AND seq BETWEEN 1 AND ${ADDENDUM_MAX_COUNT}) OR (kind = 'OUTCOME' AND seq = ${OUTCOME_SEQ}))`), 'v2_49 の seq が ADDENDUM_MAX_COUNT・OUTCOME_SEQ と違う')
// 見える範囲は相談の本文と同じ(サーバーだけ。anon・authenticated から読めない)
assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'))
assert.ok(sql.includes('REVOKE ALL ON TABLE case_addenda FROM anon, authenticated'))
assert.ok(!/CREATE POLICY/i.test(sql))

// 0 件の相談を作り直すのは書き足したときだけ。毎日の処理で作り直すこと(#143)は 2026-12-09 にやめた。
// 作り終えた印(suggestions_generated_at)を外すコードは書き足しの API だけにある
function sourcesUnder(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sourcesUnder(path)
    return /\.(ts|tsx)$/.test(e.name) ? [path] : []
  })
}
const resetters = sourcesUnder('src').filter((path) => /suggestions_generated_at:\s*null/.test(readFileSync(join(process.cwd(), path), 'utf8')))
assert.deepEqual(resetters, ['src/app/api/cases/[id]/addenda/route.ts'])
assert.ok(!readFileSync(join(process.cwd(), 'src/app/api/cron/auto-close-cases/route.ts'), 'utf8').includes('regenerateEmptySuggestions'))

// 表を読むのは caseAddenda.ts と、経過の有無だけを見る毎日の処理だけ。種類で絞らずに読むと、経過が分類・提案・追記の回数に混ざる
const readers = sourcesUnder('src').flatMap((path) => [...readFileSync(join(process.cwd(), path), 'utf8').matchAll(/from\('case_addenda'\)\.select\([^\n]*/g)].map((m) => [path, m[0]] as const))
assert.deepEqual([...new Set(readers.map(([path]) => path))].sort(), ['src/lib/server/caseAddenda.ts', 'src/lib/server/caseKnowledge.ts'])
for (const [path, read] of readers) assert.match(read, /\.eq\('kind', '(ADDENDUM|OUTCOME)'\)/, `${path}: ${read}`)

// 書き足せるか: 相談を決められる人が、受付中で、提案を作り終えて 0 件の相談に、回数の上限まで
const open = { canDecide: true, status: 'OPEN', suggestionsGenerated: true, suggestionCount: 0, addendumCount: 0 }
assert.equal(addendumBlocker(open), null)
assert.equal(addendumBlocker({ ...open, addendumCount: ADDENDUM_MAX_COUNT - 1 }), null)
assert.equal(addendumBlocker({ ...open, addendumCount: ADDENDUM_MAX_COUNT }), 'LIMIT')
assert.equal(addendumBlocker({ ...open, canDecide: false }), 'NOT_DECIDER')
for (const status of ['MATCHED', 'RESOLVED', 'CLOSED', 'CANCELLED']) assert.equal(addendumBlocker({ ...open, status }), 'NOT_OPEN', status)
// 作っている途中(届けた直後・書き足した直後)は書き足せない。提案が 1 件でもあれば書き足せない
assert.equal(addendumBlocker({ ...open, suggestionsGenerated: false }), 'PENDING')
assert.equal(addendumBlocker({ ...open, suggestionCount: 1 }), 'HAS_SUGGESTIONS')
// 決められない人には、上限より先にその理由を返す(API は 404 にする)
assert.equal(addendumBlocker({ ...open, canDecide: false, addendumCount: ADDENDUM_MAX_COUNT }), 'NOT_DECIDER')

// 書き足しの文: 前後の空白を除いて 1〜500 字。空・空白だけ・長すぎ・文字列でないものは断る
assert.equal(sanitizeAddendum('  半年前から  '), '半年前から')
assert.equal(sanitizeAddendum(''), null)
assert.equal(sanitizeAddendum(' \n\t '), null)
assert.equal(sanitizeAddendum('あ'.repeat(ADDENDUM_MAX_CHARS)), 'あ'.repeat(ADDENDUM_MAX_CHARS))
assert.equal(sanitizeAddendum('あ'.repeat(ADDENDUM_MAX_CHARS + 1)), null)
assert.equal(sanitizeAddendum(` ${'あ'.repeat(ADDENDUM_MAX_CHARS)} `), 'あ'.repeat(ADDENDUM_MAX_CHARS))
assert.equal(sanitizeAddendum(null), null)
// 見えない文字だけの文は、空と同じ。文の中の見えない文字(絵文字をつなぐ字など)は、書いたとおり残す
for (const blank of ['\u200b', ' \u200b\ufeff\u2060 ', '\u3164', '\u2800\u00ad', '\ufe0f\u200d']) assert.deepEqual([sanitizeAddendum(blank), isBlankText(blank)], [null, true], JSON.stringify(blank))
assert.equal(sanitizeAddendum('👨‍👩‍👧 と暮らせています'), '👨‍👩‍👧 と暮らせています')

// 解決のあとの経過で、運営に知らせる文。お礼と、困っていたころの「限界」は外す
for (const thanks of ['助けていただき、売上が戻りました', 'もう限界でしたが、立て直せました', '助けてもらって、なんとか立て直せました', '近所の人が助けてくれました。', '助けてくださった皆さんに感謝しています', '本当に助けて頂きました', '助けてくれてありがとうございました', '助けていただきありがとうございます', '助けていただき感謝しています', '支援団体の人に助けてもらいました', 'もう限界だと思っていましたが、落ち着きました', '限界だったころに比べて楽になりました', '助けていただいたので、不安がなくなりました', '市の窓口で家賃の補助を受けました', '助けてもらって元気になりました', '助けてもらったこと、感謝しています', 'つらいときに助けていただき、ありがとうございました', 'いつでも相談できて、助けてくれました']) assert.equal(outcomeNeedsCheck(thanks), false, thanks)
for (const heavy of ['今も暴力が続いています', '死にたい', 'もう限界で死にたい', '助けて', '助けてください', '助けてくださいませんか', '助けてほしい', '助けてもらえません', '助けてもらえなかった', '助けてもらっていません', '助けていただきたいです', '助けてくれる人がいません', '助けてくれなかった', '助けてくれませんか', '助けていただきましたが、また暴力を受けています',
  // 迷う文は知らせる側に倒す(#278 の検証で、落ちていた文)
  'もう限界です', '限界。消えてしまいたい', 'もう限界', '限界でしたら教えてください', '限界だと思っています', '限界でしたが、今も限界です', '誰か助けてくれる？', '助けてもらえるでしょうか', '助けてもらえるなら', 'いつでも助けてもらえるようになりました', '誰か助けてくれますか',
  '誰にも助けてもらったことがない', '助けてもらってもいません', '助けてもらったことはありません', '助けてくれた人はいない', '助けてくれた人は、いません', '助けてくれた人がいなかった', '助けてくださった方はおらず、一人です', '助けてもらった覚えがない', '助けてもらえたとは思えません', '助けてもらってない', '助けてくれても、だめでした', '助けてもらえたらいいのに', '助けてもらいたい', '助けてもらいに行けない', '助けていただきません', '助けてくれたのでしょうか', 'I still want to die', 'La violencia sigue',
  // お礼の形に似ていて、お礼ではない文・はっきりしない文
  '助けてもらったのに、また殴られています', '助けてもらったこと、一度もない', '助けてもらったと思ったけど違った', '助けてもらったが違った', '限界だと思っていたけどまだ続いている', '助けてもらいました。でも、また殴られています', '助けてもらいたい、感謝します', '助けていただけたら感謝します', '助けていただけますか、感謝します', '限界でした。']) assert.equal(outcomeNeedsCheck(heavy), true, heavy)
// 相談の本文と追記の判定は変えない
for (const same of ['助けていただき', 'もう限界']) assert.equal(raiseWithAddendum({ subject: 'PERSON', currentIndicatorIds: [], indicatorSource: 'AI', urgency: 'Medium', isSensitive: false, reasons: [], text: same, ai: { ok: true, indicatorIds: [], urgent: false, sensitive: false } }).raised.sensitive, true, same)
assert.equal(sanitizeAddendum(123), null)
// 絵文字は JavaScript では 2 単位、DB の char_length では 1 文字。ここで通るものは DB の CHECK も通る
assert.equal(sanitizeAddendum('😀'.repeat(ADDENDUM_MAX_CHARS / 2)), '😀'.repeat(ADDENDUM_MAX_CHARS / 2))
assert.equal(sanitizeAddendum('😀'.repeat(ADDENDUM_MAX_CHARS / 2 + 1)), null)

// 作り直しを待つか: 作り終えていなければ、届けてから・最後に書き足してから 45 秒は待つ。過ぎたらその場で作る
const now = Date.parse('2026-12-09T03:00:00Z')
const pending = (over: Partial<Parameters<typeof suggestionsPending>[0]>) => suggestionsPending({ generatedAt: null, createdAt: '2026-12-01T00:00:00Z', lastAddendumAt: null, now, windowMs: 45_000, ...over })
assert.equal(pending({}), false)
assert.equal(pending({ createdAt: '2026-12-09T02:59:30Z' }), true)
assert.equal(pending({ lastAddendumAt: '2026-12-09T02:59:30Z' }), true)
assert.equal(pending({ lastAddendumAt: '2026-12-09T02:59:00Z' }), false)
assert.equal(pending({ generatedAt: '2026-12-09T02:59:50Z', lastAddendumAt: '2026-12-09T02:59:30Z' }), false)

// AI に渡す相談文: 本文 → いつから → どうしたいか → 書き足し(古い順)。空の書き足しは入れない
assert.equal(
  caseBodyForAi({ description: ' 隣の人と言い合いになった ', since: '半年前', wish: '', addenda: [' 引っ越さずに解決したい ', '  ', '夜も眠れない'] }),
  '隣の人と言い合いになった\nいつから: 半年前\n書き足し: 引っ越さずに解決したい\n書き足し: 夜も眠れない',
)
// 書き足しがなければ今までと同じ(体験ページ・届けるときの分類)
assert.equal(caseBodyForAi({ description: '家賃が払えない', since: null, wish: '住み続けたい' }), '家賃が払えない\nどうしたいか: 住み続けたい')

// 書き足しを合わせた判定: 緊急・機微は上げる方向だけ。18歳未満の印(MINOR)は残る
const base = {
  subject: 'PERSON' as const,
  currentIndicatorIds: ['11.1.1'],
  indicatorSource: 'AI',
  urgency: 'Medium',
  isSensitive: false,
  reasons: [] as ('WORDS' | 'MINOR' | 'INDICATOR' | 'AI' | 'AI_UNAVAILABLE' | 'ADMIN' | 'ADMIN_CLEARED')[],
  text: '隣の人と言い合いになった\n書き足し: 半年前から',
}
const calm = { ok: true as const, indicatorIds: ['1.2.1'], urgent: false, sensitive: false }

// 緊急だった相談は、AI が緊急でないと言っても緊急のまま
assert.equal(raiseWithAddendum({ ...base, urgency: 'High', ai: calm }).urgency, 'High')
// 書き足した言葉に命・暴力の言葉があれば緊急・機微に上げる(AI が使えなくても)
const words = raiseWithAddendum({ ...base, text: `${base.text}\n書き足し: もう限界で死にたい`, ai: calm })
assert.equal(words.urgency, 'High')
assert.ok(words.sensitiveReasons.includes('WORDS'))
assert.equal(words.isSensitive, true)
// AI が緊急・機微と判定すれば上げる
const aiUp = raiseWithAddendum({ ...base, ai: { ok: true, indicatorIds: ['1.2.1'], urgent: true, sensitive: true } })
assert.equal(aiUp.urgency, 'High')
assert.deepEqual(aiUp.sensitiveReasons, ['AI'])
// AI が選んだ指標に緊急の印があれば緊急・機微(INDICATOR)に上げる
const indicatorUp = raiseWithAddendum({ ...base, ai: { ok: true, indicatorIds: ['16.2.1'], urgent: false, sensitive: false } })
assert.equal(indicatorUp.urgency, 'High')
assert.ok(indicatorUp.sensitiveReasons.includes('INDICATOR'))
// 今ある理由は消さない(18歳未満・前の指標の印)。AI が機微でないと言っても機微のまま
const minor = raiseWithAddendum({ ...base, isSensitive: true, reasons: ['MINOR', 'INDICATOR'], ai: calm })
assert.deepEqual(minor.sensitiveReasons, ['MINOR', 'INDICATOR'])
assert.equal(minor.isSensitive, true)
// AI が使えないときは機微(AI_UNAVAILABLE)を足し、指標と緊急度は今のまま
const unavailable = raiseWithAddendum({ ...base, ai: { ok: false } })
assert.deepEqual(unavailable.sensitiveReasons, ['AI_UNAVAILABLE'])
assert.equal(unavailable.isSensitive, true)
assert.equal(unavailable.urgency, 'Medium')
assert.deepEqual(unavailable.indicatorIds, ['11.1.1'])
assert.equal(unavailable.replacedIndicators, false)
// 運営が機微を外した相談は、ほかの理由が増えても機微に戻さない(運営の決めが先。理由は記録に残る)
const cleared = raiseWithAddendum({ ...base, reasons: ['AI_UNAVAILABLE', 'ADMIN_CLEARED'], ai: { ok: true, indicatorIds: ['1.2.1'], urgent: false, sensitive: true } })
assert.equal(cleared.isSensitive, false)
assert.ok(cleared.sensitiveReasons.includes('ADMIN_CLEARED') && cleared.sensitiveReasons.includes('AI') && cleared.sensitiveReasons.includes('AI_UNAVAILABLE'))
// どの組み合わせでも、判定は下がらない(緊急 → 緊急、機微の理由は消えない)
for (const urgency of ['High', 'Medium', null]) {
  for (const reasons of [[], ['WORDS'], ['MINOR'], ['AI_UNAVAILABLE'], ['ADMIN'], ['MINOR', 'AI']] as (typeof base.reasons)[]) {
    for (const ai of [calm, { ok: false as const }, { ok: true as const, indicatorIds: [], urgent: false, sensitive: false }]) {
      for (const isSensitive of [false, true]) {
        const r = raiseWithAddendum({ ...base, urgency, isSensitive, reasons, ai })
        if (urgency === 'High') assert.equal(r.urgency, 'High')
        for (const reason of reasons) assert.ok(r.sensitiveReasons.includes(reason), `${reason} が消えた`)
        if (isSensitive || (reasons.length > 0 && !reasons.includes('ADMIN_CLEARED'))) assert.equal(r.isSensitive, true)
      }
    }
  }
}

// 理由の並びのない古い機微の相談(v1 から移したものなど)も、書き足しで機微を外さない
const legacy = raiseWithAddendum({ ...base, isSensitive: true, reasons: [], ai: calm })
assert.equal(legacy.isSensitive, true)
assert.equal(legacy.raised.sensitive, false)

// 上がった判定(運営に知らせる): 緊急でなかった相談が緊急に・機微でなかった相談が機微になったときだけ
assert.deepEqual(raiseWithAddendum({ ...base, ai: calm }).raised, { urgent: false, sensitive: false })
assert.deepEqual(words.raised, { urgent: true, sensitive: true })
assert.deepEqual(raiseWithAddendum({ ...base, urgency: 'High', ai: { ok: true, indicatorIds: [], urgent: true, sensitive: true } }).raised, { urgent: false, sensitive: true })
assert.deepEqual(raiseWithAddendum({ ...base, isSensitive: true, reasons: ['AI'], text: `${base.text}\n書き足し: 助けて`, ai: calm }).raised, { urgent: true, sensitive: false })
assert.deepEqual(raiseWithAddendum({ ...base, isSensitive: true, urgency: 'High', reasons: ['WORDS'], ai: { ok: true, indicatorIds: ['16.2.1'], urgent: true, sensitive: true } }).raised, { urgent: false, sensitive: false })
// AI が使えず機微にしたときも知らせる(運営が確かめて外せるように)
assert.deepEqual(unavailable.raised, { urgent: false, sensitive: true })
// 運営が機微を外した相談は機微に戻らないので、機微としては知らせない(緊急に上がれば緊急として知らせる)
assert.deepEqual(cleared.raised, { urgent: false, sensitive: false })
assert.deepEqual(raiseWithAddendum({ ...base, reasons: ['ADMIN_CLEARED'], text: `${base.text}\n書き足し: 死にたい`, ai: calm }).raised, { urgent: true, sensitive: false })

// 指標: AI が選んだ指標の相談は選び直したものに替える。本人が選んだ v2 の初めの相談は替えない。AI が何も選ばなければ今のまま
assert.deepEqual(raiseWithAddendum({ ...base, ai: calm }).indicatorIds, ['1.2.1'])
assert.equal(raiseWithAddendum({ ...base, ai: calm }).replacedIndicators, true)
assert.deepEqual(raiseWithAddendum({ ...base, indicatorSource: undefined, ai: calm }).indicatorIds, ['11.1.1'])
assert.deepEqual(raiseWithAddendum({ ...base, indicatorSource: undefined, currentIndicatorIds: [], ai: calm }).indicatorIds, ['1.2.1'])
assert.deepEqual(raiseWithAddendum({ ...base, ai: { ok: true, indicatorIds: [], urgent: false, sensitive: false } }).indicatorIds, ['11.1.1'])
// その主体の選択肢にない番号は捨てる
assert.deepEqual(raiseWithAddendum({ ...base, ai: { ok: true, indicatorIds: ['99.9.9'], urgent: false, sensitive: false } }).indicatorIds, ['11.1.1'])

// 機微の引き上げ(sensitivity.ts): 書き足しのときの足し方
assert.deepEqual(raiseSensitivity([], { urgentWords: false, ai: { ok: true, indicatorCodes: [], sensitive: false } }, urgentCodes()).reasons, [])
assert.deepEqual(raiseSensitivity(['MINOR'], { urgentWords: true, ai: { ok: false } }, urgentCodes()).reasons, ['WORDS', 'MINOR', 'AI_UNAVAILABLE'])
assert.deepEqual(raiseSensitivity(['AI'], { urgentWords: false, ai: { ok: true, indicatorCodes: [], sensitive: true } }, urgentCodes()).reasons, ['AI'])

// 「12/9 に書き足し」の日付は日本時間(12/8 16:00 UTC は 12/9 1:00 JST)
assert.equal(addendumDate('2026-12-08T16:00:00Z', 'ja'), '12/9')
assert.equal(addendumDate('2026-12-08T14:59:00Z', 'ja'), '12/8')
assert.equal(addendumDate('2026-12-09T03:00:00Z', 'es'), '9/12')

console.log('caseAddenda: ok')
