import { consulteeWithdrew } from './visibility'

// 「運営から伝えてもらう」(case_referrals)を、これから伝えてよい相談か。
// 取り消した・解決した・終わった相談と、相談者が退会した相談は、団体に伝えない(運営の一覧と件数にも入れない)
export function mayTell(c: { status: string; consultee_withdrawn_at: string | null }): boolean {
  return (c.status === 'OPEN' || c.status === 'MATCHED') && !consulteeWithdrew(c)
}
