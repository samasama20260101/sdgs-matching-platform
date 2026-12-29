// 相談者が「講じた対策とその後の経過」を書く入口(v2_49)を開けているか。既定は閉じている。開くのは CASE_OUTCOME_OPEN が「true」のときだけ。
// 開けるのは、経過を要約に使うことをプライバシーポリシーに書いたあと(今の第2条7項は「相談の内容のみから」。開く手順は docs/operations.md §5.11)。
// 見るのはサーバーだけで、画面は /api/me の caseOutcomeOpen を使う(開けている環境でだけ付く)。
// 閉じているあいだは、書く欄・保存・要約への利用・運営への知らせが動かない。前に書かれた経過は、消さず、読める人にはそのまま見せる
export function caseOutcomeOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.CASE_OUTCOME_OPEN?.trim() === 'true'
}
