// コーディネーターの新しい申し込みを受け付けているか(#212。契約の約款ができるまで閉じておく。2026-12-28 岡本さん)。
// 既定は閉じている。開くのは、COORDINATOR_APPLICATIONS_OPEN が「true」で、同意してもらう約款(下の coordinatorTerms)も決まっているときだけ
// (約款のないまま募集が始まらないように。開く手順は docs/operations.md §5.3.1)。
// 見るのはサーバーだけで、画面は /api/me の coordinatorApplicationsOpen を使う(画面と API が同じ値になる)。
// 閉じるのは /api/coordinator/application だけ。契約のある団体の本契約の申し込みは、約款が決まっていれば受け、運営の契約の操作は止めない
type Env = Record<string, string | undefined>

// 申し込みのときに同意してもらう約款。版と、読めるページ(https)の両方がそろっているときだけ
export type CoordinatorTerms = { version: string; url: string }
export function coordinatorTerms(env: Env = process.env): CoordinatorTerms | null {
  const version = env.COORDINATOR_TERMS_VERSION?.trim() ?? ''
  const url = env.COORDINATOR_TERMS_URL?.trim() ?? ''
  return version && URL.canParse(url) && new URL(url).protocol === 'https:' ? { version, url } : null
}

export function coordinatorApplicationsOpen(env: Env = process.env): boolean {
  return env.COORDINATOR_APPLICATIONS_OPEN?.trim() === 'true' && coordinatorTerms(env) !== null
}
