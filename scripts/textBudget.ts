// 画面にいつも出ている説明の文を、ファイルごとに数える(docs/ui_rules.md「画面の文の量」)。
//   npm run text:budget                         … 減った分だけ、上限(scripts/text-budget.json)を下げる
//   npm run text:budget -- --raise <ファイル> "理由"  … 正当に増えたとき、理由を残して上限を上げる
//   npm run text:budget -- --list [ファイル]      … いま数えている文を見る
// 数え方: messages/ja の文のうち、画面の部品(tsx)が開かなくても見える所に出すもの。同じ鍵の en・es の字数も持つ。
// 数え切れないもの: tsx に直接書いた文(運営の画面)と、props で受け取った t の文。変数に入れてから details の中に出す文は、見えるものとして数える
// 数えないもの: i の中(Tip)・開いた先(details)・押したあとに出るもの・誤りの知らせ・読み上げだけの文字・題とボタンの名前・人が書いた文・規約の本文
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

export const LOCALES = ['ja', 'en', 'es'] as const
type Locale = (typeof LOCALES)[number]
export type Budget = { sentences: number } & Record<Locale, number>
export type BudgetEntry = Budget & { why?: string }
export type Found = { key: string; sentences: number } & Record<Locale, number>

// 鍵を変数で渡していて、どの文か読み切れない呼び出しの数。検査の抜け道になるので増やさない(減ったら下げる)
export const UNREAD_MAX = 16

export const BUDGET_PATH = 'scripts/text-budget.json'
// 上限の記録がないファイル(新しい画面・部品)の上限。1 文・40 字。en・es は、今の文言の長さの比(約 2.4 倍・2.6 倍)から
export const NEW_FILE: Budget = { sentences: 1, ja: 40, en: 100, es: 110 }
// 字数の上限は、言い回しの直しで毎回落ちないように、この幅で切り上げて記録する
const STEP: Record<Locale, number> = { ja: 20, en: 50, es: 50 }

// 中が、開かないと見えない・起きたあとに出る部品
const LATER = new Set(['Tip', 'MoreMenu', 'ErrorNote', 'FieldError'])
// 部品に渡す誤りの文。入力に誤りがあるまま送ろうとしたあとにだけ出る
const ERROR_ATTRIBUTES = /^(error|countryError)$/
// 開いて読む部品。最初から開いているもの(open・defaultOpen)は、いつも出ている文に数える
const FOLDS = new Set(['details', 'Disclosure', 'FoldRow'])
// 題・ボタン・選択肢など、文でも説明ではないもの
const NAMES = new Set(['Heading', 'SectionLabel', 'FieldName', 'Button', 'ButtonLink', 'ButtonAnchor', 'summary', 'button', 'option', 'title', 'h1', 'h2', 'h3'])
const NAME_ATTRIBUTES = /^(aria-.*|placeholder|alt|label|title|action|legend)$/

const unquoted = (message: string) => message.replace(/[「『][^」』]*[」』]/g, '')
// 文の数。「。」の数か、「。」がなくても言い切っていれば 1
export function sentencesOf(message: string): number {
  const text = unquoted(message)
  const marks = text.match(/。/g)?.length ?? 0
  const rest = (text.split('。').at(-1) ?? '').trim()
  return marks + (/(です|ます|ません|ました|ください|でした)$/.test(rest) ? 1 : 0)
}
const length = (message: string) => [...message.replace(/\s+/g, ' ')].length

export function loadMessages(root: string, locale: Locale): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string') out.set(path, value)
    else for (const [k, v] of Object.entries(value as object)) walk(v, path ? `${path}.${k}` : k)
  }
  const dir = join(root, 'messages', locale)
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) walk(JSON.parse(readFileSync(join(dir, f), 'utf8')), f.slice(0, -'.json'.length))
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// t('a.b')・t(ok ? 'a' : 'b')・t(`points.${key}.body`) の引数から、当てはまる鍵の形を作る。読み切れないときは null
function patterns(arg: ts.Expression): string[] | null {
  if (ts.isStringLiteralLike(arg)) return [escapeRe(arg.text)]
  if (ts.isParenthesizedExpression(arg) || ts.isAsExpression(arg)) return patterns(arg.expression)
  if (ts.isConditionalExpression(arg)) {
    const [a, b] = [patterns(arg.whenTrue), patterns(arg.whenFalse)]
    return a && b ? [...a, ...b] : null
  }
  if (ts.isTemplateExpression(arg)) {
    const fixed = arg.head.text + arg.templateSpans.map((s) => s.literal.text).join('')
    return fixed ? [escapeRe(arg.head.text) + arg.templateSpans.map((s) => `[^.]+${escapeRe(s.literal.text)}`).join('')] : null
  }
  return null
}

const tagOf = (node: ts.JsxElement | ts.JsxOpeningElement | ts.JsxSelfClosingElement, source: ts.SourceFile) => (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText(source)

// 初めは出ていない状態の名前(useState(null)・useState(false))。これで出し分ける文は、押したあとに出る
function offStates(source: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const walk = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.initializer && /^useState(<[^]*>)?\((null|false)?\)$/.test(node.initializer.getText(source))) {
      const first = node.name.elements[0]
      if (first && ts.isBindingElement(first)) names.add(first.name.getText(source))
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return names
}
function needsAction(condition: string, off: ReadonlySet<string>): boolean {
  if (condition.includes('||')) return false
  return [...off].some((name) => new RegExp(`(^|[^!\\w.])${name}\\b(?!\\s*(===|==)\\s*(null|false))`).test(condition))
}

// 同意の欄(CheckRow)と、開いて読む行の要点(Disclosure・FoldRow の summary)。文の形でなくても、字数を数える
function isPoint(call: ts.Node, source: ts.SourceFile): boolean {
  const holder = ts.findAncestor(call.parent, (n) => ts.isJsxAttribute(n) || ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n))
  if (!holder) return false
  if (ts.isJsxAttribute(holder)) return holder.name.getText(source) === 'summary' && FOLDS.has(tagOf(holder.parent.parent as ts.JsxOpeningElement | ts.JsxSelfClosingElement, source))
  return tagOf(holder as ts.JsxElement | ts.JsxSelfClosingElement, source) === 'CheckRow'
}

// 開かなくても見える所にある説明か
function isAlwaysShown(call: ts.Node, source: ts.SourceFile, off: ReadonlySet<string>): boolean {
  let inJsx = false
  let attribute = ''
  for (let node = call.parent, child: ts.Node = call; node; child = node, node = node.parent) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.right === child && needsAction(node.left.getText(source), off)) return false
    if (ts.isConditionalExpression(node) && node.whenTrue === child && needsAction(node.condition.getText(source), off)) return false
    if (ts.isJsxAttribute(node) && NAME_ATTRIBUTES.test(node.name.getText(source))) return false
    if (ts.isJsxAttribute(node) && ERROR_ATTRIBUTES.test(node.name.getText(source))) return false
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText(source))) return false
    if (ts.isJsxAttribute(node)) attribute = node.name.getText(source)
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      inJsx = true
      const tag = tagOf(node, source)
      if (LATER.has(tag) || NAMES.has(tag)) return false
      const attributes = (ts.isJsxElement(node) ? node.openingElement : node).attributes.properties.filter(ts.isJsxAttribute)
      // 閉じていても見えるのは、Disclosure と FoldRow の要点(summary)だけ
      if (FOLDS.has(tag) && attribute !== 'summary' && !attributes.some((a) => /^(open|defaultOpen)$/.test(a.name.getText(source)))) return false
      attribute = ''
      const className = attributes.find((a) => a.name.getText(source) === 'className')
      if (className && /\bsr-only\b/.test(className.getText(source))) return false
    }
    // setError(t(…)) のように、操作のあとに出すもの
    if (!inJsx && ts.isCallExpression(node) && /^(set[A-Z]|throw|console\.|new )/.test(node.expression.getText(source))) return false
    if (!inJsx && (ts.isThrowStatement(node) || ts.isCatchClause(node))) return false
  }
  return true
}

export function analyze(code: string, fileName: string, messages: Record<Locale, Map<string, string>>): { found: Found[]; unread: string[] } {
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  // 部品(関数)ごとに、t の名前がどの置き場所を指すか
  const namespaces = new Map<ts.Node, Map<string, string>>()
  const scopeOf = (node: ts.Node): ts.Node => ts.findAncestor(node.parent, (n) => ts.isFunctionLike(n) || ts.isSourceFile(n)) ?? source
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const m = /(?:useTranslations|getTranslations)\(\s*(?:\{[^}]*namespace:\s*)?['"]([^'"]*)['"]/.exec(node.initializer.getText(source))
      if (m) {
        const scope = scopeOf(node)
        namespaces.set(scope, (namespaces.get(scope) ?? new Map<string, string>()).set(node.name.text, m[1]))
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(source)
  const off = offStates(source)
  const found = new Map<string, Found>()
  const unread: string[] = []
  const spaceOf = (call: ts.Node, name: string): string | undefined => {
    for (let scope = scopeOf(call); ; scope = scopeOf(scope)) {
      const space = namespaces.get(scope)?.get(name)
      if (space !== undefined || ts.isSourceFile(scope)) return space
    }
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const target = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : ''
      const space = target ? spaceOf(node, target) : undefined
      if (space !== undefined && isAlwaysShown(node, source, off)) {
        const forms = patterns(node.arguments[0])
        const point = isPoint(node, source)
        if (!forms) unread.push(node.getText(source))
        for (const form of forms ?? []) {
          const re = new RegExp(`^${escapeRe(space)}\\.${form}$`)
          for (const [key, text] of messages.ja) {
            if (!re.test(key)) continue
            const sentences = sentencesOf(text)
            if (sentences > 0 || point) found.set(key, { key, sentences, ja: length(text), en: length(messages.en.get(key) ?? ''), es: length(messages.es.get(key) ?? '') })
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { found: [...found.values()], unread }
}

export function total(found: readonly Found[]): Budget {
  const sum = (k: keyof Budget) => found.reduce((n, f) => n + f[k], 0)
  return { sentences: sum('sentences'), ja: sum('ja'), en: sum('en'), es: sum('es') }
}
export const roundUp = (b: Budget): Budget => ({ sentences: b.sentences, ja: Math.ceil(b.ja / STEP.ja) * STEP.ja, en: Math.ceil(b.en / STEP.en) * STEP.en, es: Math.ceil(b.es / STEP.es) * STEP.es })
const KEYS = ['sentences', ...LOCALES] as const
export const exceeds = (now: Budget, limit: Budget) => KEYS.some((k) => now[k] > limit[k])
export const canLower = (now: Budget, limit: Budget) => KEYS.some((k) => roundUp(now)[k] < limit[k])
export const fitsNewFile = (now: Budget) => !exceeds(now, NEW_FILE)

export function analyzeRepo(root: string) {
  const messages = { ja: loadMessages(root, 'ja'), en: loadMessages(root, 'en'), es: loadMessages(root, 'es') }
  const files = ['src/app/[locale]', 'src/components'].flatMap((dir) => (readdirSync(join(root, dir), { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx')).map((f) => join(root, dir, f))).sort()
  return new Map(files.map((f) => [relative(root, f).replaceAll('\\', '/'), analyze(readFileSync(f, 'utf8'), f, messages)]))
}
export const readBudget = (root: string) => JSON.parse(readFileSync(join(root, BUDGET_PATH), 'utf8')) as Record<string, BudgetEntry>

function main(args: string[]) {
  const root = process.cwd()
  const now = analyzeRepo(root)
  if (args[0] === '--list') {
    for (const [file, { found, unread }] of now) {
      if ((args[1] && file !== args[1]) || (found.length === 0 && unread.length === 0)) continue
      console.log(`${file} ${JSON.stringify(total(found))}`)
      for (const f of found) console.log(`  ${f.sentences} 文 ${f.ja} 字  ${f.key}`)
      for (const u of unread) console.log(`  (鍵を読み切れない) ${u}`)
    }
    return
  }
  if (args[0] === '--raise' && !now.has(args[1] ?? '')) throw new Error(`ファイルが見つかりません: ${args[1]}(リポの一番上からの道で書いてください)`)
  const budget = args[0] === '--init' ? {} : readBudget(root)
  const next: Record<string, BudgetEntry> = {}
  for (const [file, { found }] of now) {
    const t = total(found)
    const limit = budget[file]
    if (args[0] === '--init' || (args[0] === '--raise' && args[1] === file)) {
      if (args[0] === '--raise' && !args[2]?.trim()) throw new Error('上げる理由を書いてください')
      if (!fitsNewFile(t)) next[file] = { ...roundUp(t), ...(args[2] ? { why: args[2].trim() } : {}) }
    } else if (limit && !fitsNewFile(t)) {
      const r = roundUp(t)
      next[file] = { sentences: Math.min(r.sentences, limit.sentences), ja: Math.min(r.ja, limit.ja), en: Math.min(r.en, limit.en), es: Math.min(r.es, limit.es), ...(limit.why ? { why: limit.why } : {}) }
    }
  }
  writeFileSync(join(root, BUDGET_PATH), `{\n${Object.entries(next).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`)
  console.log(`${BUDGET_PATH}: ${Object.keys(next).length} ファイル`)
}
if (process.argv[1]?.endsWith('textBudget.ts')) main(process.argv.slice(2))
