// 毎日の自動処理の締め切り(純粋関数)。日数は盤 05 の「解決の報告から14日で自動で確定」「30日動きがなければ終了」
// 「24時間申し出がなければ、地域のコーディネーターの一覧に回す」
export const AUTO_RESOLVE_DAYS = 14
export const INACTIVE_DAYS = 30
export const ESCALATE_HOURS = 24
// 14 日と 30 日は、規約(2027-01-04 施行)の日から数える。前のアプリの相談は、数えずに切り替えると、公開の翌朝にまとめて終わってしまう
export const COUNT_FROM = Date.parse('2027-01-04T00:00:00+09:00')

// 解決の要約を毎日の処理で作り直す期間(#229)。解決から 10 分たつまでは、確定の直後の処理に任せる。
// 30 日を過ぎても作れない相談は、作り直しをやめる(作れない相談が、1 回の件数の枠をふさぎ続けないように)
export const SUMMARY_WAIT_MINUTES = 10
export const SUMMARY_RETRY_DAYS = 30

const HOUR = 60 * 60 * 1000

export function summaryRetryWindow(now: Date) {
  return {
    after: new Date(now.getTime() - SUMMARY_RETRY_DAYS * 24 * HOUR).toISOString(),
    before: new Date(now.getTime() - SUMMARY_WAIT_MINUTES * 60 * 1000).toISOString(),
  }
}

// 施行日から数えて日数に届くまでは、どの相談も当てはまらない時刻(1970 年)を返す
function daysBefore(now: Date, days: number): string {
  const at = now.getTime() - days * 24 * HOUR
  return new Date(at > COUNT_FROM ? at : 0).toISOString()
}

export function autoCloseCutoffs(now: Date) {
  return {
    autoResolveBefore: daysBefore(now, AUTO_RESOLVE_DAYS),
    inactiveBefore: daysBefore(now, INACTIVE_DAYS),
    escalateBefore: new Date(now.getTime() - ESCALATE_HOURS * HOUR).toISOString(),
  }
}

// 支える側の札の「待っている時間」(画面の見直し 所見 3)。24 時間までは時間、それより長いと日数で出す。
// 長く待っている印(赤)は LONG_WAIT_HOURS を超えたものだけに付ける(ほぼ全部が赤だと目立たせる意味がない)
export const LONG_WAIT_HOURS = 72

export type WaitingLabel = { unit: 'hours' | 'days'; value: number; long: boolean }

export function waitingLabel(hours: number): WaitingLabel {
  const h = Math.max(0, Math.floor(hours))
  const long = h >= LONG_WAIT_HOURS
  return h < 24 ? { unit: 'hours', value: h, long } : { unit: 'days', value: Math.floor(h / 24), long }
}
