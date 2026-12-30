// 会社の掲載の状態の呼び方(運営の「会社の一覧」と相談の画面)
import type { CompanyState } from '@/lib/server/companyListings'

export const COMPANY_STATE_TEXT: Record<CompanyState, string> = { SHOWN: '掲載中', HIDDEN: '運営が停止', UNLISTED: '一覧の更新で外れた会社' }
