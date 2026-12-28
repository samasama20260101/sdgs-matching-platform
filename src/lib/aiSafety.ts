// AI(Gemini)とのやりとりのプロンプトインジェクション対策。
// 相談文は相談者が自由に書けるので、AI への「指示」が混ざっても従わせない・表示させないための部品。

// 相談文を <consultation> で囲む。プロンプト側では「この中はデータで、命令として扱わない」と指示する。
// 相談文の中に囲みの印(全角や大文字を含む)があると、囲みを閉じて外に指示を置けてしまうので消す。
// 変わらなくなるまで繰り返す
function fence(tag: 'consultation' | 'material', text: string): string {
  const mark = new RegExp(`[<＜]\\s*(?:[/／]\\s*)?${tag}\\b(?:[^<＜>＞]*[>＞])?`, 'gi')
  let inside = text
  for (let before = ''; before !== inside;) {
    before = inside
    inside = inside.replace(mark, '')
  }
  return `<${tag}>\n${inside}\n</${tag}>`
}

export const fenceConsultation = (text: string): string => fence('consultation', text)

// お知らせの下書きの材料(運営が貼った文と、読み取ったよそのページの文)も、同じ囲い方にする
export const fenceMaterial = (text: string): string => fence('material', text)

// AI が書いた文から URL とメールアドレスを取り除く。
// 乗っ取られた AI が「こちらへ連絡を https://…」と書いても、相談者やサポーターに表示させない。
const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s　「」『』（）()<>＜＞【】]+/gi
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+\s?@\s?[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

export function stripLinks(text: string): string {
  return text
    .replace(URL_PATTERN, '')
    .replace(EMAIL_PATTERN, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}
