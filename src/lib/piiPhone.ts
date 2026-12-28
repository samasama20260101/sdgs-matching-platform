// 電話番号の書き方のうち、日本の番号の決まった形(pii.ts の正規表現)で拾えないもの: 海外の番号と、区切りが 2 つ以上・全角やいろいろなハイフンの番号。
// 外部通信も副作用もない純関数だけを置く。
//
// 数字のまとまり(空白・ハイフン・かっこ・点で区切った並び)を取り出し、語(空白までの並び)の組み合わせのうち、電話番号の形のものを選ぶ。
//   国番号つき(+ で始まる): 合計 7〜15 桁
//   0 で始まる: 9〜17 桁(国際電話の 00・010・011 から書いたものを含む)
//   すぐ前に「電話」「WhatsApp」などの言葉がある: 7〜15 桁。2 桁ずつの並び(55 12 34 56 78)も
//   どれでもない: 電話番号によくある区切り方(PLAIN_SHAPE)のものだけ。血圧・家賃・人数などの数の並びと区別できないため
// 金額・日付・年・指標の番号(3.4.2)・小数・範囲の並び(120-80 130-85)と、すぐ前か後ろに数量の言葉があるものは、相談の中身なので電話とみなさない。
// 区切りのない 7 桁以上の数字は、pii.ts の【番号】が拾う

export type PhoneSpan = { start: number; end: number }

const HYPHENS = '\\-−‐‑‒–—―ー─﹣'
// 改行はまたがない(縦に並べた別々の数をつながない)
const SEPARATOR = `[${HYPHENS}. \\t\\u00a0()]`
const JOINING = new RegExp(`[${HYPHENS}.]`)
const RUN = new RegExp(`(?:\\(?\\+[ \\t]?)?\\(?[0-9]+(?:${SEPARATOR}{1,3}[0-9]+)*`, 'g')
// 「電話代」「携帯料金」「phone bill」のあとは金額(「電話(代表)」「TEL(代)」は番号)
const CUE = /(?:電話(?:番号)?|携帯(?:番号)?|ケータイ|スマホ|\b(?:TEL|WhatsApp|Viber|phone|mobile|cell(?:phone)?|tel[eé]fono|m[oó]vil|cel(?:ular)?)\b)(?![^0-9\n]{0,8}(?:代(?![表理)])|料|\bbill\b))[^0-9\n]{0,8}$/i

// すぐ後ろが金額(pii.ts の【番号】でも使う)
export const AMOUNT_AFTER = String.raw`\s?(?:円|[万億千]円|億|ドル|ユーロ|ウォン|ペソ|レアル|タカ|ルピー|ポンド|人民元|%|[€$¥£₩]|(?:[Yy]en|JPY|USD|EUR|MXN|BDT|COP|ARS|CLP|PEN|BRL|VND|KRW|CNY|PHP|IDR|INR|GBP|(?:de )?pesos?|[Ee]uros?|[Dd]ollars?|[Tt]aka|tk|[Rr]upees?|rupias?|reales|soles|đồng)\b)`
const UNIT_AFTER = new RegExp(`^${AMOUNT_AFTER}`)
// すぐ後ろの、数の単位らしい字。電話番号のすぐ後ろに続く文(「日中に」「時間が」)とは区別できないので、ほかに番号になる切り方がないか見る
const COUNTER_AFTER = /^(?:人|件|個|歳|才|回|年|月|日|時|分|秒|週|階|番|台|か月|ヶ月|万|千|kg|km|cm|mm)/i
// 数の単位と分かるもの。「日中」「時間が」「名前」「日本」のような続き方は除く
const QUANTITY_AFTER = /^\s?(?:人(?![事数気])|名(?![前義古])|件(?!名)|個(?!人)|歳|才|回(?!線)|年(?![中末齢])|日(?![中本曜時])|時(?!間)|時間(?![がはなにも])|分(?!か)|秒|週(?!末)|階|台(?![風湾])|か月|ヶ月|万|千(?!葉)|(?:kg|km|cm|mm|mg|ml|g|personas?|people|persons?|participants?|participantes?|employees|empleados|habitantes|minutes|minutos)\b)/i
// すぐ前の、数量の言葉。「家賃 …」「体重は …」「deuda de …」
const QUANTITY_BEFORE = /(?:(?:血圧|血糖値?|体重|身長|体温|脈拍|心拍数?|人口|人数|件数|回数|点数|枚数|従業員数?|社員数?|家賃|年収|月収|収入|支出|売上|給料|給与|手取り|借金|貯金|年金|料金|賃金|残高|合計|[代費額])(?:は|が|も)?|\b(?:deudas?|debts?|salary|income|rent|alquiler|renta|sueldo|salario|ingresos|gastos|precio|price|cost|amount|total|weight|peso|blood pressure|presi[oó]n|glucosa|population|poblaci[oó]n|participants|participantes|employees|empleados)(?: (?:de|of|is|es|was|era))?)\s?[:=、]?\s*$/i
const MONEY_BEFORE = /(?:[¥$€£₩]|\b(?:USD|EUR|JPY|MXN|BDT|Rs\.?))\s?$/i
// 桁区切り・時刻・分数の途中(1,200 / 10:30 / 1/3)から始まる・そこで終わる並び
const PART_BEFORE = /(?:(?<![0-9])[0-9]{1,3},|[0-9][:/])$/
const PART_AFTER = /^(?:,[0-9]{3}(?![0-9-])|[:/][0-9])/
// 「CASE-00012-…」のような、文字とハイフンに続く番号
const CODE_BEFORE = /[A-Za-z][-_]$/

// 手がかりのないときに、電話とみなす区切り方(まとまりを空白でつないで見る)。前に国番号が付いてもよい
const COUNTRY_CODE = '(?:(?:1|7|[2-9][0-9]{1,2}) )?'
const PLAIN_SHAPE = new RegExp(`^${COUNTRY_CODE}(?:${[
  '[2-9]\\d{2} \\d{3} \\d{4}', // 555 123 4567
  '[2-9]\\d{2} \\d{3} \\d{2} \\d{2}', // 912 345 67 89
  '[2-9]\\d{2} \\d{7,8}', // 984 1234567
  '[6-9]\\d{2} \\d{3} \\d{3}', // 612 345 678(1〜5 で始まる 3 桁ずつの並びは、血圧や血糖値と区別できない)
  '[6-9]\\d{2} \\d{2} \\d{2} \\d{2}', // 612 34 56 78
  '[6-9]\\d{2} \\d{6}', // 612 345678
  '[67] \\d{2} \\d{2} \\d{2} \\d{2}', // 6 12 34 56 78
  '[1-9]\\d{1,2} \\d{4,5} \\d{4}', // 55 1234 5678 ・ 138 1234 5678 ・ 11 91234 5678
  '[1-9]\\d \\d{3} \\d{4}', // 81 234 5678
  '[1-9]\\d \\d{3} \\d{2} \\d{2}', // 90 123 45 67
  '[1-9]\\d \\d{7,8}', // 30 12345678
  '[6-9]\\d{4} \\d{5}', // 98765 43210
  '[1-9]\\d{3} \\d{6}', // 1712 345678
  '[6-9]\\d{3} \\d{3} \\d{3}', // 7912 345 678
  '[1-9]\\d 9 \\d{4} \\d{4}', // 11 9 1234 5678
].join('|')})$`)
// 1712-345-678。空白だけの区切り(1500 300 200)は数の並びと区別できないので、ハイフンか国番号が付くときだけ
const HYPHENED_SHAPE = /^(?:880 )?1[3-9]\d{2} \d{3} \d{3}$/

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

// 手がかりがなくても、区切り方だけで電話番号と分かるか
function isPlainShape(words: Word[]): boolean {
  const shape = words.flatMap((w) => w.groups).join(' ')
  return PLAIN_SHAPE.test(shape) || ((words.at(-1)?.joined || shape.startsWith('880 ')) === true && HYPHENED_SHAPE.test(shape))
}

// 2 桁ずつの番号(55 12 34 56 78)
const PAIRS = /^[0-9]{2}(?: [0-9]{2}){4}$/

// plus: + で始まる / cue: すぐ前に電話の言葉がある / quantity: すぐ前に数量の言葉がある
type Context = { plus: boolean; cue: boolean; quantity: boolean }

function isPhone(words: Word[], text: string, o: Context): boolean {
  const groups = words.flatMap((w) => w.groups)
  const digits = groups.join('').length
  if (isOtherNumber(words, text)) return false
  // 区切りのある語が 2 つ以上なら、番号ではなく数の範囲や小数の並び
  if (words.filter((w) => w.joined).length > 1) return false
  if (o.plus) return digits >= 7 && digits <= 16
  // 「10 090-1234-5678」の 10 は番号ではない
  if (words.some((w, i) => i > 0 && w.groups[0].startsWith('0') && w.groups.join('').length >= 9)) return false
  if (groups.length < 2) return /^0[0-9]{9,10}$/.test(groups[0])
  // 桁区切りの金額の途中(3 000 000 の 000)
  if (groups[0] === '000') return false
  const international = groups[0].length > 1 && groups[0].startsWith('0')
  // どのまとまりも 0 で終わる並び(1200 1500 1800)は、きりのよい数
  const round = groups.every((g) => g.endsWith('0'))
  if (!international && !o.cue) {
    // 3 桁ごとに区切った金額・人口(150 000 000)
    const thousands = groups.at(-1) === '000' && groups.slice(1).every((g) => g.length === 3)
    return !o.quantity && !round && !thousands && isPlainShape(words)
  }
  if (o.cue && groups.every((g) => g.length === 2)) return digits >= 8 && digits <= 14 && !round && (words.length === 1 || words.every((w) => !w.joined))
  // 1 桁のまとまりは、国番号(1・7)や市外局番の 1 つだけ
  const singles = groups.flatMap((g, i) => (g.length === 1 ? [i] : []))
  if (singles.length > 1 || (singles[0] ?? 0) > 1) return false
  if (groups.filter((g) => g.length >= 6).length > 1) return false
  if (international) return digits >= 9 && digits <= 17
  return groups.some((g) => g.length >= 3) && digits >= 7 && digits <= 15
}

// text は半角にそろえたもの(pii.ts の normalizeForDetection)
export function detectPhones(text: string): PhoneSpan[] {
  const found: PhoneSpan[] = []
  for (const m of text.matchAll(RUN)) {
    const words = wordsOf(m[0], m.index)
    const plusAt = m[0].indexOf('+')
    const measured = QUANTITY_BEFORE.test(text.slice(Math.max(0, m.index - 24), m.index))
    // 数量の言葉は、同じ桁数の数が続くあいだ、並びの全体にかかる(「体重 655 648 639 642」)
    const seriesEnd = measured ? words.findIndex((w) => w.groups.join('').length !== words[0].groups.join('').length) : 0
    let i = 0
    while (i < words.length) {
      const plus = i === 0 && plusAt >= 0
      const before = text.slice(Math.max(0, m.index - 24), plus ? m.index + plusAt : words[i].start)
      const opened = before.replace(/\($/, '')
      const end = PART_BEFORE.test(opened) || MONEY_BEFORE.test(opened) || (!plus && CODE_BEFORE.test(opened))
        ? -1
        : longestPhone(words, i, text, { plus, cue: CUE.test(opened), quantity: measured && (seriesEnd < 0 || i < seriesEnd) })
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
function longestPhone(words: Word[], from: number, text: string, o: Context): number {
  let counted = -1
  for (let to = Math.min(words.length, from + MAX_WORDS) - 1; to >= from; to -= 1) {
    const after = text.slice(words[to].end, words[to].end + 12)
    if (UNIT_AFTER.test(after) || PART_AFTER.test(after)) continue
    if (!isPhone(words.slice(from, to + 1), text, o)) continue
    // 電話の言葉のあとにあって、区切り方も電話番号のものなら、後ろに数の単位らしい字が続いても番号(「電話は 612 345 678 週に3回」)
    const span = words.slice(from, to + 1)
    const certain = o.cue && (isPlainShape(span) || PAIRS.test(span.flatMap((w) => w.groups).join(' ')))
    if (!o.plus && !certain && !words[from].groups[0].startsWith('0') && QUANTITY_AFTER.test(after)) continue
    // 「612 345 678 2人で」の 2 は番号ではない。1 つ短くしても番号になるなら、そちらにする
    if (to > from && COUNTER_AFTER.test(after)) { counted = Math.max(counted, to); continue }
    return to
  }
  return counted
}
