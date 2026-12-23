// 時刻を日本時間で書く(運営の画面)。DB の時刻は UTC なので、そのまま切り出すと日本の朝 9 時までは前の日になる
const DAY = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' })
const TIME = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function write(format: Intl.DateTimeFormat, iso: string | null | undefined): string {
  const date = iso ? new Date(iso) : null
  return date && !Number.isNaN(date.getTime()) ? format.format(date) : '—'
}

export const jstDay = (iso: string | null | undefined) => write(DAY, iso)
export const jstTime = (iso: string | null | undefined) => write(TIME, iso)
