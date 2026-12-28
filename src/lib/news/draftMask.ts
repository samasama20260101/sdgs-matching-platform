// お知らせの AI 下書きの材料を、AI に送る前に伏せる(純粋関数。サーバーと運営の画面の両方から使う)。
// 伏せ方は相談と同じ maskPii(プライバシーポリシー第6条3項)。違うのは 1 つだけで、「2026年12月30日」のような日付は残す:
// 連絡先ではなく、メンテナンスの日時・掲載日・申し込みの期限として記事に欠かせないため(生年月日は伏せる)。
// 団体名・活動地域・電話の受付時間などは、もともと伏せない。公開の電話番号や URL は、個人のものと見分けられないので伏せ、運営が書き足す
import { maskPiiDetailed, PII_PLACEHOLDERS, type PiiCategory } from '../pii'

export type HiddenCounts = Partial<Record<PiiCategory, number>>

const label = (cat: PiiCategory) => PII_PLACEHOLDERS[cat].slice(1, -1)

export function maskNewsMaterials<T extends Record<string, string | undefined>>(materials: T): { materials: T; hidden: HiddenCounts } {
  const hidden: HiddenCounts = {}
  const masked = Object.fromEntries(Object.entries(materials).map(([key, value]) => {
    if (!value) return [key, value]
    const { text, counts } = maskPiiDetailed(value, { keep: ['date'] })
    for (const [cat, n] of Object.entries(counts) as [PiiCategory, number][]) hidden[cat] = (hidden[cat] ?? 0) + n
    return [key, text]
  })) as T
  return { materials: masked, hidden }
}

// 下書きに伏せた印がそのまま残ったら「[要確認: 電話番号]」に替える。[要確認] や印が残っている間は公開できない(bodyBlocks.ts)
export function confirmHiddenParts(text: string): string {
  return (Object.keys(PII_PLACEHOLDERS) as PiiCategory[]).reduce((t, cat) => t.replaceAll(PII_PLACEHOLDERS[cat], `[要確認: ${label(cat)}]`), text)
}

// 下書きができたときの知らせに添える文。何も伏せていなければ空
export function hiddenNote(hidden: HiddenCounts): string {
  const parts = (Object.keys(PII_PLACEHOLDERS) as PiiCategory[]).flatMap((cat) => (hidden[cat] ? [`${label(cat)} ${hidden[cat]}件`] : []))
  return parts.length === 0 ? '' : `材料の連絡先などは、AI に送る前に伏せました(${parts.join('・')})。伏せたもののうち、記事に載せるものは、材料を見て書き入れてください。`
}
