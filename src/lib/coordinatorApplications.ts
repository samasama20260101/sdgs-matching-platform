// コーディネーターの新しい申し込みを受け付けているか(#212。契約の約款ができるまで閉じておく。2026-12-28 岡本さん)。
// 既定は閉じている。開くのは COORDINATOR_APPLICATIONS_OPEN が「true」のときだけ(開く手順は docs/operations.md §5.3.1)。
// 見るのはサーバーだけで、画面は /api/me の coordinatorApplicationsOpen を使う(画面と API が同じ値になる)。
// 閉じるのは /api/coordinator/application だけ。契約のある団体の本契約の申し込み・更新と、運営の契約の操作は止めない
export function coordinatorApplicationsOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.COORDINATOR_APPLICATIONS_OPEN?.trim() === 'true'
}
