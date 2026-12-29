// 手紙の消印の日付(日本時間)。上の行に年、下の行に月と日
export function stampLines(at: string | null, locale: string): [string, string] | null {
  const date = at ? new Date(at) : null
  if (!date || Number.isNaN(date.getTime())) return null
  const parts = (language: string, month: 'numeric' | 'short') => Object.fromEntries(new Intl.DateTimeFormat(language, { year: 'numeric', month, day: 'numeric', timeZone: 'Asia/Tokyo' }).formatToParts(date).map((p) => [p.type, p.value]))
  if (locale === 'ja') {
    const p = parts('en-US', 'numeric')
    return [p.year, `${p.month}.${p.day}`]
  }
  const p = parts(locale === 'es' ? 'es-ES' : 'en-US', 'short')
  return [p.year, locale === 'es' ? `${p.day} ${p.month}` : `${p.month} ${p.day}`]
}
