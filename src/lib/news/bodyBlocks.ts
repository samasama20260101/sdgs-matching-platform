// お知らせ本文の段落分け(公開側の描画と管理画面のプレビューで共用、サーバー/クライアントどちらでも使える)。
// 書式: 空行=段落 / 行頭「## 」=小見出し
import { PII_PLACEHOLDERS } from '../pii'

export type NewsBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; lines: string[] }

export function splitNewsBlocks(body: string) {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((block) => block.trim())
    .filter(Boolean)
}

// 「## 小見出し」の次の行にそのまま本文が続く書き方(AI の下書きがこの形になる)でも、
// 見出しは 1 行目だけにして、残りは段落にする(以前は段落ごと見出しの太字になっていた)
export function parseNewsBody(body: string): NewsBlock[] {
  const result: NewsBlock[] = []
  for (const block of splitNewsBlocks(body)) {
    const lines = block.split('\n')
    if (lines[0].startsWith('## ')) {
      const text = lines[0].slice(3).trim()
      if (text) result.push({ kind: 'heading', text })
      const rest = lines.slice(1).filter((line) => line.trim() !== '')
      if (rest.length > 0) result.push({ kind: 'paragraph', lines: rest })
    } else {
      result.push({ kind: 'paragraph', lines })
    }
  }
  return result
}

// URL は ASCII だけ(日本語の文が URL の直後に続いても巻き込まない)。末尾の句読点・閉じ括弧は URL に含めない
export const URL_SOURCE = "https?:\\/\\/[A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%]+"
export const TRAILING_PUNCTUATION = /[.,;:!?)\]'"]+$/
const URL_ONLY_LINE = new RegExp(`^${URL_SOURCE}$`)

// 1 行だけの URL の段落なら、その URL(札にして出す)
export function cardUrlOf(block: NewsBlock): string | null {
  return block.kind === 'paragraph' && block.lines.length === 1 && URL_ONLY_LINE.test(block.lines[0])
    ? block.lines[0].replace(TRAILING_PUNCTUATION, '')
    : null
}

// 記事の中で札にして出す URL(本文の 1 行だけの URL と、外部リンク)
export function newsCardUrls(post: { body: string; external_url: string | null }): string[] {
  const urls = parseNewsBody(post.body).flatMap((block) => cardUrlOf(block) ?? [])
  return post.external_url ? [...urls, post.external_url] : urls
}

// AI の下書きが「材料にない情報」に残す印と、AI に送る前に連絡先などを伏せた印(【電話番号】など)。どちらかが残ったままでは公開させない
const PLACEHOLDER_PATTERN = /[[［【(（]\s*要確認/

export function hasUnresolvedPlaceholder(...texts: string[]) {
  return texts.some((text) => PLACEHOLDER_PATTERN.test(text) || Object.values(PII_PLACEHOLDERS).some((mark) => text.includes(mark)))
}
