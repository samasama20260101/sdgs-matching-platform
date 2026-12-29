// 画面にいつも出ている説明の文が増えていないこと(docs/ui_rules.md「画面の文の量」)。数え方は scripts/textBudget.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { analyze, analyzeRepo, BUDGET_PATH, canLower, exceeds, fitsNewFile, NEW_FILE, readBudget, sentencesOf, total, UNREAD_MAX, type Budget, type Found } from '../textBudget'

const root = join(__dirname, '../..')
const show = (b: Budget) => `${b.sentences} 文・${b.ja} 字(en ${b.en}・es ${b.es})`
const KEEP = '取り消せないこと・だれでも見られるようになること・危機の連絡先・同意の要点は、短くするために消さないでください。'
const listed = (found: readonly Found[]) => found.map((f) => `    ${f.sentences} 文 ${f.ja} 字  ${f.key}`).join('\n')

test('いつも出ている説明の文が、ファイルごとの上限を超えない', () => {
  const budget = readBudget(root)
  const over: string[] = []
  const lower: string[] = []
  const now = analyzeRepo(root)
  for (const [file, { found }] of now) {
    const t = total(found)
    const limit = budget[file]
    if (limit ? exceeds(t, limit) && !fitsNewFile(t) : !fitsNewFile(t)) over.push(`  ${file}\n    いま ${show(t)} / 上限 ${show(limit ?? NEW_FILE)}\n${listed(found)}`)
    else if (limit && (canLower(t, limit) || fitsNewFile(t))) lower.push(file)
  }
  assert.equal(over.length, 0, `画面にいつも出ている説明が、上限より増えました。

${over.join('\n')}

次の順に考えてください(docs/ui_rules.md「画面の文の量」):
  1. 今ある文を置き換える・消す(題やボタンの名前で分かること、2 回目の説明)
  2. くわしい説明を、Tip・Disclosure の中か、規約へのリンクに移す
  3. 起きたあとに言えばよいことは、そのときに出す
${KEEP}
それらや、新しい状態の表示で増えるのが正しいときは、理由を残して上限を上げます:
  npm run text:budget -- --raise "<ファイル>" "理由"`)
  assert.equal(lower.length, 0, `説明が減りました。${KEEP}消していなければ、上限を下げて、いっしょにコミットしてください: npm run text:budget\n  ${lower.join('\n  ')}`)
  const unread = [...now].flatMap(([file, a]) => a.unread.map((u) => `${file}: ${u}`))
  assert.equal(unread.length, UNREAD_MAX, `どの文か読み切れない t(変数) の数が変わりました。増えたなら、鍵の形がソースから読める書き方(テンプレートの文字列か、条件の式)にしてください。減ったなら UNREAD_MAX を下げてください:\n  ${unread.join('\n  ')}`)
  const gone = Object.keys(budget).filter((f) => !now.has(f))
  assert.equal(gone.length, 0, `${BUDGET_PATH} に、もうないファイルがあります。npm run text:budget で外してください: ${gone.join(', ')}`)
})

test('文の数え方。言い切りの文は「。」がなくても数え、題や選択肢のような言葉と、かぎの中は数えない', () => {
  assert.equal(sentencesOf('送りました。返事をお待ちください。'), 2)
  assert.equal(sentencesOf('あとから変えられます'), 1)
  assert.equal(sentencesOf('運営と面談済み'), 0)
  assert.equal(sentencesOf('「届きました。」と出たら終わり'), 0)
})

test('開かないと見えない文・起きたあとに出す文・ボタンの名前は数えず、開かなくても見える文を数える', () => {
  const ja = new Map([['app.x.shown', '見えます。'], ['app.x.tip', '仕組みです。'], ['app.x.fail', '送れませんでした。'], ['app.x.button', '同意します'], ['app.x.points.a.body', 'ひとつ目です。'], ['app.x.points.b.body', 'ふたつ目です。'], ['app.x.off', 'オフです。']])
  const code = (body: string) => `function A(){ const t = useTranslations('app.x'); const go = () => setError(t('fail')); return <div>${body}</div> }`
  const keys = (body: string) => analyze(code(body), 'a.tsx', { ja, en: new Map(), es: new Map() }).found.map((f) => f.key.replace('app.x.', ''))
  assert.deepEqual(keys(`<Lead>{t('shown')}</Lead><Tip label="i">{t('tip')}</Tip><ErrorNote>{t('fail')}</ErrorNote><Button>{t('button')}</Button>`), ['shown'])
  // 入力欄の誤りの文は、送ろうとしたあとに出る
  assert.deepEqual(keys(`<TextField error={wrong ? t('fail') : null} hint={t('shown')} /><FieldError id="e">{wrong && t('off')}</FieldError>`), ['shown'])
  assert.deepEqual(keys(`<details><summary>{t('shown')}</summary>{t('tip')}</details>`), [])
  // 押したあとに出る文(初めは出ていない状態で出し分ける)は数えない。出ていないあいだの文は数える
  const asked = (body: string) => analyze(`function A(){ const t = useTranslations('app.x'); const [asking, setAsking] = useState<string | null>(null); return <div>${body}</div> }`, 'a.tsx', { ja, en: new Map(), es: new Map() }).found.map((f) => f.key.replace('app.x.', ''))
  assert.deepEqual(asked(`{asking === e.id && <Lead>{t('shown')}</Lead>}{asking ? <p>{t('tip')}</p> : <p>{t('off')}</p>}{!asking && <p>{t('fail')}</p>}`), ['off', 'fail'])
  // 同意の欄と、開いて読む行の要点は、文の形でなくても数える(字数だけ増えるのを見落とさない)
  const points = analyze(code(`<Disclosure title="x" summary={t('fact')} /><CheckRow checked={a}>{t('fact')}</CheckRow><p>{t('fact')}</p>`), 'a.tsx', { ja: new Map([['app.x.fact', '運営・支援団体など']]), en: new Map(), es: new Map() }).found
  assert.deepEqual(points.map((f) => [f.key, f.sentences, f.ja]), [['app.x.fact', 0, 9]])
  // 開いて読む部品は、閉じていても見える要点だけ。最初から開いていれば中も数える
  assert.deepEqual(keys(`<Disclosure title={t('tip')} summary={t('shown')}>{t('off')}</Disclosure>`), ['shown'])
  assert.deepEqual(keys(`<Disclosure title="x" defaultOpen={OPEN}><p>{t('off')}</p></Disclosure>`), ['off'])
  // 同じ名前の t でも、部品ごとの置き場所で読む
  const two = "function A(){ const t = useTranslations('app.x.points'); return <p>{t(`${k}.body`)}</p> } function B(){ const t = useTranslations('app.x'); return <p>{t('shown')}</p> }"
  assert.deepEqual(analyze(two, 'a.tsx', { ja, en: new Map(), es: new Map() }).found.map((f) => f.key), ['app.x.points.a.body', 'app.x.points.b.body', 'app.x.shown'])
  // 部品に渡す説明・条件で変わる文・組み立てた鍵も拾う
  assert.deepEqual(keys(`<Toggle label="x" description={on ? t('shown') : t('off')} />`), ['shown', 'off'])
  assert.deepEqual(keys('{list.map((k) => <p key={k}>{t(`points.${k}.body`)}</p>)}'), ['points.a.body', 'points.b.body'])
})

test('短くするために消してはいけない文が、開かなくても見える所にある', () => {
  const now = analyzeRepo(root)
  const kept: Record<string, string[]> = {
    // 書いた内容は送られないこと・要配慮個人情報は書かないこと(プライバシーポリシー 第1条)
    'src/app/[locale]/trial/page.tsx': ['consult.trial.safe', 'consult.trial.sensitiveBody'],
    // 取り消せないこと・相談の内容も消せること・進行中の相談の扱い・LINE の連携の解除
    'src/app/[locale]/me/withdraw/page.tsx': ['app.withdraw.lead', 'app.withdraw.choiceLead', 'app.withdraw.choiceNote', 'app.withdraw.openCases', 'app.me.withdrawLineNote'],
    // 名前や連絡先を書かないこと
    'src/components/consult/WriteFlow.tsx': ['consult.write.noPersonalInfo', 'consult.write.noPersonalInfoOrg'],
    // 相談の内容を漏らさないこと・年齢の申告・同意(支え手向け利用規約 前文・第1条7項)
    'src/components/support/SupporterConsent.tsx': ['support.terms.points.purpose', 'support.terms.adult', 'support.terms.agree'],
    // 「相談を書く」を団体の名前のすぐ下に置くので、この団体から申し出が届くとは限らないこと
    'src/app/[locale]/supporters/[id]/page.tsx': ['app.supporters.detail.offerNote'],
  }
  for (const [file, keys] of Object.entries(kept)) {
    const shown = new Set(now.get(file)?.found.map((f) => f.key))
    assert.deepEqual(keys.filter((k) => !shown.has(k)), [], `${file}: 見えなくなった文`)
  }
})
