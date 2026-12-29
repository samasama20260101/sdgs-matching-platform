// 同じサイトの中のパスだけを通す(純粋関数)。外から渡された行き先(?next=・?redirect=)は、必ずここを通す(オープンリダイレクト対策)。
// ブラウザは「\」を「/」と読み、改行やタブを読み飛ばすので、それらを断り、URL として解いてから origin を確かめる。
// 解いたあとのパスが「//」で始まるもの(「/.//…」など)も、次に解かれたときに外のサイトになるので断る
const BASE = 'https://same-origin.invalid'

export function sameOriginPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/')) return null
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null
  if (!URL.canParse(value, BASE)) return null
  const url = new URL(value, BASE)
  if (url.origin !== BASE || url.pathname.startsWith('//')) return null
  return `${url.pathname}${url.search}${url.hash}`
}
