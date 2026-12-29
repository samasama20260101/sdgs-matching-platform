// 会社も相談の提案に入れるか(#207)。動くのは COMPANY_LISTINGS_ENABLED が「true」の環境だけ(手順は docs/operations.md §5.12)。
// 無ければ、種類を選ぶ AI の呼び出し・相談の画面と API・運営の画面が、機能のなかったときと同じになる(scripts/tests/companyListingsDb.test.ts)。
// 見るのはサーバーだけで、運営の画面は /api/me の companyListings を使う
export function companyListingsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.COMPANY_LISTINGS_ENABLED?.trim() === 'true'
}
