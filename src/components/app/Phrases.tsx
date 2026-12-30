// 文節で折り返す短い文(日本語)。messages の「|」が、折り返してよい所。「|」のない文(英語・スペイン語)は、そのまま出す
export function Phrases({ text }: { text: string }) {
  const parts = text.split('|')
  return parts.length === 1 ? text : <>{parts.map((part, i) => <span key={i} className="inline-block">{part}</span>)}</>
}
// 読み上げや名前に使うとき
export const plainText = (text: string): string => text.replaceAll('|', '')
