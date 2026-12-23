// お知らせ本文の描画(公開ページと管理画面のプレビューで共用)。サーバー専用の部品は持たないので、どちらからでも使える。
// 書式は4規則だけ: 空行=段落 / 行頭「## 」=小見出し / 文中の http(s) URL は自動リンク / URL を1行だけで置くと OGP カード
// React 要素で組み立てるので dangerouslySetInnerHTML は使わない。
import React from 'react'
import { cardUrlOf, parseNewsBody, TRAILING_PUNCTUATION, URL_SOURCE } from '@/lib/news/bodyBlocks'

function linkify(text: string, keyPrefix: string): React.ReactNode[] {
  const pattern = new RegExp(URL_SOURCE, 'g')
  const nodes: React.ReactNode[] = []
  let last = 0
  let index = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '')
    if (match.index > last) nodes.push(text.slice(last, match.index))
    nodes.push(
      <a
        key={`${keyPrefix}-${index++}`}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all text-night underline underline-offset-4"
      >
        {url}
      </a>
    )
    last = match.index + url.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

// renderLinkCard: 1 行だけの URL をどう見せるか(公開ページは OGP カード、管理画面のプレビューは仮のカード)
export function NewsBodyView({ body, renderLinkCard }: { body: string; renderLinkCard: (url: string, key: number) => React.ReactNode }) {
  const blocks = parseNewsBody(body)
  return (
    <div className="flex flex-col gap-4 text-lead leading-[1.9] text-ink">
      {blocks.map((block, blockIndex) => {
        if (block.kind === 'heading') {
          return (
            <h2 key={blockIndex} className="m-0 pt-4 font-heading text-head font-bold leading-[1.6] text-pretty">
              {block.text}
            </h2>
          )
        }
        const cardUrl = cardUrlOf(block)
        if (cardUrl) return renderLinkCard(cardUrl, blockIndex)
        return (
          <p key={blockIndex} className="m-0">
            {block.lines.map((line, lineIndex) => (
              <React.Fragment key={lineIndex}>
                {lineIndex > 0 && <br />}
                {linkify(line, `${blockIndex}-${lineIndex}`)}
              </React.Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
