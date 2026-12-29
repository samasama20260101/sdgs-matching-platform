// 世界の人数の書き方。上から 2 けたに丸め、日本語は「8億5,000万」のように億と万で書く(くわしい数は /support/contributions/[code] の画面にある)
export function roundPeople(value: number): number {
  if (!(value > 0)) return 0
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(value)) - 1)
  return Math.round(value / unit) * unit
}

export function formatPeople(value: number, locale: string): string {
  const n = roundPeople(value)
  // スペイン語は、10億からも百万で数える(2100 millones)
  if (locale === 'es' && n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('es-ES')} millones`
  if (locale !== 'ja') return new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'long' }).format(n)
  const oku = Math.floor(n / 100_000_000)
  const man = Math.floor((n % 100_000_000) / 10_000)
  if (n < 1_000_000) return n.toLocaleString('ja-JP')
  return `${oku > 0 ? `${oku.toLocaleString('ja-JP')}億` : ''}${man > 0 ? `${man.toLocaleString('ja-JP')}万` : ''}`
}

// 統計を出した機関の名前(messages の support.contrib.sources)。知らない機関は null で、出典の文を出さない
const SOURCES = [['jmp', /UNICEF/], ['who', /WHO|World Health/], ['worldBank', /World Bank/], ['fao', /FAO/], ['itu', /ITU/]] as const
export type SourceKey = (typeof SOURCES)[number][0]
export const sourceKey = (source: string): SourceKey | null => SOURCES.find(([, name]) => name.test(source))?.[0] ?? null
