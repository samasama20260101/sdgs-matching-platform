// 規約 3 冊(利用規約・支え手向け利用規約・プライバシーポリシー)の文を、条・項・箇条書き・表に分ける(純粋)。
// 文は src/content/legal/ に、Word の 1 段落を 1 つの文字列のまま置く。形はここで読み取るので、文を直すときは文字列だけを差し替える。
//   「1　」で始まる段落 = 項(番号は書いてあるとおりに出す) / 「・」で始まる行 = 箇条書き / ほか = ふつうの段落

export type LegalTable = { columns: readonly string[]; rows: readonly (readonly string[])[] }
export type LegalEntry = string | LegalTable
export type LegalArticle = { heading: string; body: readonly LegalEntry[] }
export type LegalDocument = {
  title: string
  dates: readonly string[]
  preamble: readonly LegalEntry[]
  articles: readonly LegalArticle[]
  closing: readonly string[]
}

export type LegalText = { kind: 'text'; text: string } | { kind: 'points'; items: string[] }
export type LegalBlock = LegalText | { kind: 'clause'; number: string; parts: LegalText[] } | ({ kind: 'table' } & LegalTable)

function toParts(lines: readonly string[]): LegalText[] {
  const parts: LegalText[] = []
  for (const line of lines) {
    if (!line.startsWith('・')) {
      parts.push({ kind: 'text', text: line })
      continue
    }
    const last = parts.at(-1)
    if (last?.kind === 'points') last.items.push(line.slice(1))
    else parts.push({ kind: 'points', items: [line.slice(1)] })
  }
  return parts
}

export function legalBlocks(body: readonly LegalEntry[]): LegalBlock[] {
  const blocks: LegalBlock[] = []
  for (const entry of body) {
    if (typeof entry !== 'string') {
      blocks.push({ kind: 'table', ...entry })
      continue
    }
    const clause = /^(\d+)　([\s\S]*)$/.exec(entry)
    if (clause) {
      blocks.push({ kind: 'clause', number: clause[1], parts: toParts(clause[2].split('\n')) })
      continue
    }
    for (const part of toParts(entry.split('\n'))) {
      // 「・」だけの段落は、すぐ前の項(または箇条書き)の続き
      const last = blocks.at(-1)
      const target = last?.kind === 'clause' ? last.parts.at(-1) : last
      if (part.kind === 'points' && target?.kind === 'points') target.items.push(...part.items)
      else if (part.kind === 'points' && last?.kind === 'clause') last.parts.push(part)
      else blocks.push(part)
    }
  }
  return blocks
}

// 条に飛ぶ id。「第5条の2」は article-5-2
const articleId = (number: string, branch?: string) => `article-${number}${branch ? `-${branch}` : ''}`

export function legalArticleId(heading: string): string | undefined {
  const m = /^第(\d+)条(?:の(\d+))?/.exec(heading)
  return m ? articleId(m[1], m[2]) : undefined
}

export const LEGAL_PATHS = { 利用規約: '/terms', 支え手向け利用規約: '/supporter-terms', プライバシーポリシー: '/privacy' } as const
export type LegalPath = (typeof LEGAL_PATHS)[keyof typeof LEGAL_PATHS]

export type LegalSpan = { text: string; href?: string; external?: boolean }

const NAME = '支え手向け利用規約|利用規約|プライバシーポリシー'
const LINKS = new RegExp(`(https?://[^\\s）」、。]+)|(お問い合わせフォーム)|(?:「(${NAME})」|(${NAME}))(?:第(\\d+)条(?:の(\\d+))?(?:\\d+項)?)?`, 'g')

// 文の中のリンク: ほかの 2 冊(条が書いてあればその条)・お問い合わせフォーム・URL。文字は変えない。
// self と同じ文書の名前はリンクにしない(「本利用規約」や、ほかの会社のプライバシーポリシーの話が当たる)
export function legalSpans(text: string, self: LegalPath): LegalSpan[] {
  const spans: LegalSpan[] = []
  let at = 0
  for (const m of text.matchAll(LINKS)) {
    const [whole, url, contact, quoted, plain, article, branch] = m
    const path = LEGAL_PATHS[(quoted ?? plain) as keyof typeof LEGAL_PATHS]
    if (path === self) continue
    if (m.index > at) spans.push({ text: text.slice(at, m.index) })
    if (url) spans.push({ text: whole, href: url, external: true })
    else if (contact) spans.push({ text: whole, href: '/contact' })
    else spans.push({ text: whole, href: article ? `${path}#${articleId(article, branch)}` : path })
    at = m.index + whole.length
  }
  if (at < text.length) spans.push({ text: text.slice(at) })
  return spans
}
