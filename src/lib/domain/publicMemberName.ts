// 支援団体の公開ページに載せるメンバーの名前の決まり(純粋関数。2026-12-29)。
// 載せるかどうかも、載せる名前も、本人だけが決める。呼び名・本名から自動で入れない。DB(migrations/v2_44)でも長さ・制御文字・URL を断る
export const PUBLIC_MEMBER_NAME_MAX = 40

export type PublicMemberNameResult = { ok: true; name: string } | { ok: false; reason: 'EMPTY' | 'LENGTH' | 'CHARACTERS' | 'URL' }

// 制御文字・見えない文字(文字の並びを逆にする印・幅のない空白・空白に見える文字など)。漢字の字形を選ぶ印(異体字セレクタ)は、名前に使うので通す
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/u
// https:// の形、www. で始まる形、example.com の形(「J.Smith」のような頭文字は通す)、x.com のような 1 文字のもの
const URL_LIKE = /:\/\/|www\.|[a-z0-9-]{2,}\.[a-z]{2,}|(?<![a-z0-9.])[a-z0-9]\.(com|net|org|co|jp|me|io|be|ly|gg|tv)(?![a-z])/i
// 敬称や「聖」の略と、大文字で始まる名前(「Dr.Smith」「St.John」)。example.com と同じ形になるので、URL かを見る前に略を外す
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'mx', 'st', 'ste', 'sr', 'sra', 'srta', 'prof', 'rev', 'fr'])
const COMMON_TLDS = new Set(['com', 'net', 'org', 'info', 'jp', 'co', 'me', 'io'])
const withoutTitles = (name: string): string =>
  name.replace(/(?<![\p{L}\p{N}-])(\p{L}{2,4})\.(?=(\p{Lu}\p{L}*))/gu, (all, title: string, next: string) => (TITLES.has(title.toLowerCase()) && !COMMON_TLDS.has(next.toLowerCase()) ? '' : all))

export function parsePublicMemberName(raw: string): PublicMemberNameResult {
  // 見えない文字は、整える前に見る(整えると、改行やタブが空白に変わって通ってしまう)
  if (HIDDEN.test(raw.trim())) return { ok: false, reason: 'CHARACTERS' }
  const name = raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
  if (name === '') return { ok: false, reason: 'EMPTY' }
  if ([...name].length > PUBLIC_MEMBER_NAME_MAX) return { ok: false, reason: 'LENGTH' }
  if (URL_LIKE.test(withoutTitles(name))) return { ok: false, reason: 'URL' }
  return { ok: true, name }
}

// 相談するときの呼び名と同じ名前か。公開ページの名前から、その人の相談だと気づかれるおそれがあるので、画面で知らせる
export function sameAsNickname(name: string, nickname: string): boolean {
  const plain = (v: string) => v.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  return plain(name) !== '' && plain(name) === plain(nickname)
}
