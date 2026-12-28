import { consulteeWithdrew } from './visibility'

// 電話する前に気づけるように、運営の画面で添えること: 台帳から外した団体か、出典で照合していない電話番号か(相談者の画面には、照合した番号だけを出す)
export type EntryNotes = { unlisted: boolean; phoneUnchecked: boolean }
export function entryNotes(e: { visibility: string; phone: string | null; verification_status: string }): EntryNotes {
  return { unlisted: e.visibility !== 'PUBLIC', phoneUnchecked: e.phone !== null && e.verification_status !== 'SOURCE_OFFICIAL' && e.verification_status !== 'VERIFIED' }
}

// 「運営から伝えてもらう」(case_referrals)を、これから伝えてよい相談か。
// 取り消した・解決した・終わった相談と、相談者が退会した相談は、団体に伝えない(運営の一覧と件数にも入れない)
export function mayTell(c: { status: string; consultee_withdrawn_at: string | null }): boolean {
  return (c.status === 'OPEN' || c.status === 'MATCHED') && !consulteeWithdrew(c)
}
