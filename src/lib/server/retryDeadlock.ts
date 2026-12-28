import 'server-only'

// DB の処理が、ほかの処理と互いに鍵を待って断られたとき(40P01)に、1 回だけやり直す。断られた側は何も変えていないので、やり直してよい。
// 退会は「本人 → 団体」、団体から外す処理は「団体 → 担当になる人」の順に鍵を取る。退会する人が担当になる人だと、互いに待つ
export async function retryDeadlock<T extends { error: { code?: string } | null }>(run: () => PromiseLike<T>): Promise<T> {
  const first = await run()
  return first.error?.code === '40P01' ? run() : first
}
