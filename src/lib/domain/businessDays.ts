// 日本の営業日(純粋関数、#241)。営業日 = 土日・国民の祝日・年末年始(12月29日〜1月3日。官公庁の休みと同じ)のどれでもない日。
// 日付はすべて日本時間で数える。支え手や相談者が日本の外にいても同じ。
// 祝日は「国民の祝日に関する法律」の決まりから求める(2020 年以降の形)。法律が変わったら直す。
// 単体テスト(scripts/tests/businessDays.test.ts)が内閣府の一覧と突き合わせる
const DAY_MS = 24 * 60 * 60 * 1000
const JST_MS = 9 * 60 * 60 * 1000

// 1970-01-01 からの日数(日本時間の日付)
const dayNumber = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) / DAY_MS
const dayInJapan = (at: Date) => Math.floor((at.getTime() + JST_MS) / DAY_MS)
// 日本時間のその日の 0 時
const startOfDay = (day: number) => new Date(day * DAY_MS - JST_MS)
// 0 = 日曜
const weekday = (day: number) => new Date(day * DAY_MS).getUTCDay()

function nthMonday(year: number, month: number, nth: number): number {
  const first = dayNumber(year, month, 1)
  return first + ((8 - weekday(first)) % 7) + (nth - 1) * 7
}

// 春分・秋分の日(1980〜2099 年に使える計算。正式な日は前の年の 2 月に官報で決まる)
const equinox = (year: number, base: number) => Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4))

function namedHolidays(year: number): Set<number> {
  return new Set([
    dayNumber(year, 1, 1), nthMonday(year, 1, 2), dayNumber(year, 2, 11), dayNumber(year, 2, 23), dayNumber(year, 3, equinox(year, 20.8431)),
    dayNumber(year, 4, 29), dayNumber(year, 5, 3), dayNumber(year, 5, 4), dayNumber(year, 5, 5), nthMonday(year, 7, 3), dayNumber(year, 8, 11),
    nthMonday(year, 9, 3), dayNumber(year, 9, equinox(year, 23.2488)), nthMonday(year, 10, 2), dayNumber(year, 11, 3), dayNumber(year, 11, 23),
  ])
}

function isHoliday(day: number): boolean {
  const named = namedHolidays(new Date(day * DAY_MS).getUTCFullYear())
  if (named.has(day)) return true
  // 振替休日: 日曜の祝日のあとの、最初の祝日でない日
  let before = day - 1
  while (named.has(before)) {
    if (weekday(before) === 0) return true
    before -= 1
  }
  // 祝日にはさまれた日
  return named.has(day - 1) && named.has(day + 1)
}

function isYearEnd(day: number): boolean {
  const date = new Date(day * DAY_MS)
  const month = date.getUTCMonth() + 1
  return (month === 12 && date.getUTCDate() >= 29) || (month === 1 && date.getUTCDate() <= 3)
}

function isWorkday(day: number): boolean {
  return weekday(day) !== 0 && weekday(day) !== 6 && !isHoliday(day) && !isYearEnd(day)
}

// 日本の祝日・振替休日か(YYYY-MM-DD)
export const isJapaneseHoliday = (ymd: string) => isHoliday(Date.parse(`${ymd}T00:00:00Z`) / DAY_MS)
export const isBusinessDay = (ymd: string) => isWorkday(Date.parse(`${ymd}T00:00:00Z`) / DAY_MS)
// その時刻が、日本時間で営業日か
export const isBusinessDayAt = (at: Date) => isWorkday(dayInJapan(at))

// from を受けた日の次の営業日を 1 日目として、count 日目が終わる時刻(日本時間の次の日の 0 時)
export function businessDaysEnd(from: Date, count: number): Date {
  let day = dayInJapan(from)
  for (let left = count; left > 0;) {
    day += 1
    if (isWorkday(day)) left -= 1
  }
  return startOfDay(day + 1)
}
