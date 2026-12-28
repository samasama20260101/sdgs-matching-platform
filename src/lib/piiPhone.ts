// 電話番号の書き方のうち、日本の番号の決まった形(pii.ts の正規表現)で拾えないもの: 海外の番号と、区切りが 2 つ以上・全角やいろいろなハイフンの番号。
// 外部通信も副作用もない純関数だけを置く。
//
// 数字のまとまり(空白・ハイフン・かっこ・点で区切った並び)を取り出し、語(空白までの並び)の組み合わせのうち、電話番号の形のものを選ぶ。
//   国番号つき(+ で始まる): 合計 7〜15 桁
//   0 で始まる: 9〜17 桁(国際電話の 00・010・011 から書いたものを含む)
//   どちらでもない: 9〜15 桁。すぐ前に「電話」「WhatsApp」などの言葉があれば 7 桁から
// 金額・日付・年・指標の番号(3.4.2)・小数・範囲の並び(120-80 130-85)は、相談の中身なので電話とみなさない。
// 区切りのない 7 桁以上の数字は、pii.ts の【番号】が拾う

export type PhoneSpan = { start: number; end: number }

const HYPHENS = '\\-−‐‑‒–—―ー─﹣'
// 改行はまたがない(縦に並べた別々の数をつながない)
const SEPARATOR = `[${HYPHENS}. \\t\\u00a0()]`
const JOINING = new RegExp(`[${HYPHENS}.]`)
const RUN = new RegExp(`(?:\\(?\\+[ \\t]?)?\\(?[0-9]+(?:${SEPARATOR}{1,3}[0-9]+)*`, 'g')
const CUE = /(?:電話(?:番号)?|携帯(?:番号)?|ケータイ|スマホ|\b(?:TEL|WhatsApp|Viber|phone|mobile|cell(?:phone)?|tel[eé]fono|m[oó]vil|celular)\b)[^0-9\n]{0,8}$/i

// すぐ後ろが金額や数の単位。「人」「時」などは、電話番号のすぐ後ろに続く文(「日中に」「時間が」)と区別できるものだけにする
const UNIT_AFTER = /^\s?(?:円|[万億千]円|億|ドル|ユーロ|ウォン|ペソ|レアル|タカ|ルピー|ポンド|人民元|%|[€$¥£₩]|(?:yen|JPY|USD|EUR|MXN|BDT|pesos?|euros?|dollars?)\b)/i
const COUNTER_AFTER = /^(?:人|件|個|歳|才|回|年|月|日|時|分|秒|週|階|番|台|か月|ヶ月|万|千|kg|km|cm|mm)/i
const MONEY_BEFORE = /(?:[¥$€£₩]|\b(?:USD|EUR|JPY|MXN|BDT|Rs\.?))\s?$/i
// 桁区切り・時刻・分数の途中(1,200 / 10:30 / 1/3)から始まる・そこで終わる並び
const PART_BEFORE = /(?:(?<![0-9])[0-9]{1,3},|[0-9][:/])$/
const PART_AFTER = /^(?:,[0-9]{3}(?![0-9-])|[:/][0-9])/
// 「CASE-00012-…」のような、文字とハイフンに続く番号
const CODE_BEFORE = /[A-Za-z][-_]$/

type Word = { start: number; end: number; groups: string[]; joined: boolean }

// 電話番号の 1 つに入る語の数の上限(「+33 6 12 34 56 78」で 6)。数だけが並ぶ長い文で、組み合わせを調べすぎないため
const MAX_WORDS = 8

const isYear = (g: string) => /^(?:19|20)[0-9]{2}$/.test(g)

function wordsOf(run: string, offset: number): Word[] {
  const words: Word[] = []
  let previousEnd = 0
  for (const m of run.matchAll(/[0-9]+/g)) {
    const between = run.slice(previousEnd, m.index)
    const last = words.at(-1)
    const spaced = /[ \t\u00a0]/.test(between) && !JOINING.test(between)
    previousEnd = m.index + m[0].length
    if (last && !spaced) {
      last.groups.push(m[0])
      last.end = offset + previousEnd
      last.joined = true
    } else {
      words.push({ start: offset + m.index, end: offset + previousEnd, groups: [m[0]], joined: false })
    }
  }
  return words
}

// 日付・年の並び・小数
function isOtherNumber(words: Word[], text: string): boolean {
  const joined = words.flatMap((w) => w.groups).join('-')
  if (/(?:^|-)(?:19|20)[0-9]{2}-(?:0?[1-9]|1[0-2])(?:-|$)/.test(joined)) return true
  if (/(?:^|-)[0-9]{1,2}-[0-9]{1,2}-(?:19|20)[0-9]{2}(?:-|$)/.test(joined)) return true
  if (words.flatMap((w) => w.groups).filter(isYear).length >= 2) return true
  return words.some((w) => w.groups.length === 2 && /^[0-9]+\.[0-9]+$/.test(text.slice(w.start, w.end)))
}

function isPhone(words: Word[], text: string, o: { plus: boolean; cue: boolean }): boolean {
  const groups = words.flatMap((w) => w.groups)
  const digits = groups.join('').length
  if (isOtherNumber(words, text)) return false
  // 区切りのある語が 2 つ以上なら、番号ではなく数の範囲や小数の並び
  if (words.filter((w) => w.joined).length > 1) return false
  if (o.plus) return digits >= 7 && digits <= 16
  // 「10 090-1234-5678」の 10 は番号ではない
  if (words.some((w, i) => i > 0 && w.groups[0].startsWith('0') && w.groups.join('').length >= 9)) return false
  if (groups.length < 2) return /^0[0-9]{9,10}$/.test(groups[0])
  // 1 桁のまとまりは、国番号(1・7)や市外局番の 1 つだけ
  const singles = groups.flatMap((g, i) => (g.length === 1 ? [i] : []))
  if (singles.length > 1 || (singles[0] ?? 0) > 1) return false
  if (groups.filter((g) => g.length >= 6).length > 1) return false
  if (groups[0].length > 1 && groups[0].startsWith('0')) return digits >= 9 && digits <= 17
  if (!groups.some((g) => g.length >= 3)) return false
  return digits >= (o.cue ? 7 : 9) && digits <= 15
}

// text は半角にそろえたもの(pii.ts の normalizeForDetection)
export function detectPhones(text: string): PhoneSpan[] {
  const found: PhoneSpan[] = []
  for (const m of text.matchAll(RUN)) {
    const words = wordsOf(m[0], m.index)
    const plusAt = m[0].indexOf('+')
    let i = 0
    while (i < words.length) {
      const plus = i === 0 && plusAt >= 0
      const before = text.slice(Math.max(0, m.index - 24), plus ? m.index + plusAt : words[i].start)
      const opened = before.replace(/\($/, '')
      const end = PART_BEFORE.test(opened) || MONEY_BEFORE.test(opened) || (!plus && CODE_BEFORE.test(opened))
        ? -1
        : longestPhone(words, i, text, { plus, cue: CUE.test(opened) })
      if (end < 0) { i += 1; continue }
      let start = plus ? m.index + plusAt : words[i].start
      // 番号の途中で閉じるかっこは、開くほうも番号に含める(「(555) 123-4567」)。番号の全体を囲むかっこは残す
      const inside = text.slice(start, words[end].end)
      if (text[start - 1] === '(' && inside.includes(')') && inside.indexOf(')') < (inside.indexOf('(') + 1 || Infinity)) start -= 1
      found.push({ start, end: words[end].end })
      i = end + 1
    }
  }
  return found
}

// words[from] から始まる、いちばん長い電話番号の終わり。なければ -1
function longestPhone(words: Word[], from: number, text: string, o: { plus: boolean; cue: boolean }): number {
  let counted = -1
  for (let to = Math.min(words.length, from + MAX_WORDS) - 1; to >= from; to -= 1) {
    const after = text.slice(words[to].end, words[to].end + 12)
    if (UNIT_AFTER.test(after) || PART_AFTER.test(after)) continue
    if (!isPhone(words.slice(from, to + 1), text, o)) continue
    // 「612 345 678 2人で」の 2 は番号ではない。1 つ短くしても番号になるなら、そちらにする
    if (to > from && COUNTER_AFTER.test(after)) { counted = Math.max(counted, to); continue }
    return to
  }
  return counted
}
