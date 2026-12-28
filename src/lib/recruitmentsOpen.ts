// 手伝いの募集(#242)の入口を開けているか。既定は閉じている。開くのは RECRUITMENTS_OPEN が「true」のときだけ(開く手順は docs/operations.md §5.9)。
// 見るのはサーバーだけで、画面は /api/me の recruitmentsOpen を使う(画面と API が同じ値になる)。
// 閉じているあいだも、退会・停止で応募を取り消す DB の trigger と、取り消しの知らせは動く
export function recruitmentsOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.RECRUITMENTS_OPEN?.trim() === 'true'
}
