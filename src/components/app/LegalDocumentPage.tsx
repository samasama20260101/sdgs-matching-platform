// 規約 3 冊の画面。文は src/content/legal/、形の読み取りは src/lib/domain/legalText.ts。ここは見た目だけを持つ
import { Link } from '@/i18n/navigation'
import { DocProse, DocSection, DocShell, DocTitle } from '@/components/app/DocShell'
import { legalArticleId, legalBlocks, legalSpans, type LegalDocument, type LegalEntry, type LegalPath, type LegalTable, type LegalText } from '@/lib/domain/legalText'

function Text({ text, self }: { text: string; self: LegalPath }) {
  return legalSpans(text, self).map((s, i) => {
    if (!s.href) return s.text
    // 長い URL は途中で折り返す(スマホの幅からはみ出させない)
    if (s.external) return <a key={i} href={s.href} rel="noopener" className="[overflow-wrap:anywhere]">{s.text}</a>
    return <Link key={i} href={s.href}>{s.text}</Link>
  })
}

function Part({ part, self }: { part: LegalText; self: LegalPath }) {
  if (part.kind === 'text') return <p><Text text={part.text} self={self} /></p>
  return <ul>{part.items.map((item, i) => <li key={i}><Text text={item} self={self} /></li>)}</ul>
}

// 本文の段は広くても 640px で、列が 6 つある表もあるので、どの幅でも 1 行ずつを縦に並べ、欄の名前を添える
function Table({ columns, rows, self }: LegalTable & { self: LegalPath }) {
  return (
    <div className="flex flex-col divide-y divide-line border-y border-line">
      {rows.map((row, r) => (
        <dl key={r} className="m-0 flex flex-col gap-2 py-4">
          {columns.map((column, c) => (
            <div key={column} className="flex flex-col">
              <dt className="text-note text-mist">{column}</dt>
              <dd className={c === 0 ? 'm-0 whitespace-pre-line font-bold' : 'm-0 whitespace-pre-line'}><Text text={row[c]} self={self} /></dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  )
}

function Body({ entries, self }: { entries: readonly LegalEntry[]; self: LegalPath }) {
  return legalBlocks(entries).map((block, i) => {
    if (block.kind === 'table') return <Table key={i} columns={block.columns} rows={block.rows} self={self} />
    if (block.kind !== 'clause') return <Part key={i} part={block} self={self} />
    return (
      <div key={i} className="flex gap-2">
        <span className="min-w-6 shrink-0">{block.number}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {block.parts.map((part, p) => <Part key={p} part={part} self={self} />)}
        </div>
      </div>
    )
  })
}

export function LegalDocumentPage({ doc, self }: { doc: LegalDocument; self: LegalPath }) {
  return (
    <DocShell jaOnly>
      <DocTitle title={doc.title} note={doc.dates.map((d) => <span key={d} className="block">{d}</span>)} />
      <div className="flex flex-col gap-8">
        <DocProse><Body entries={doc.preamble} self={self} /></DocProse>
        {doc.articles.map((a) => (
          <DocSection key={a.heading} id={legalArticleId(a.heading)} title={a.heading}>
            <Body entries={a.body} self={self} />
          </DocSection>
        ))}
        <div className="flex flex-col gap-1 border-t border-line pt-4 text-note text-mist">
          {doc.closing.map((line) => <span key={line}>{line}</span>)}
        </div>
      </div>
    </DocShell>
  )
}
