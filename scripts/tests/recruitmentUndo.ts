// migrations/v2_45〜v2_53 の冒頭に書いた戻し方の SQL を、書いてあるとおりに取り出す
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const headOf = (file: string) => readFileSync(join(process.cwd(), 'migrations', file), 'utf8').split('BEGIN;')[0].split('\n').map((l) => l.replace(/^--\s*/, ''))

// triggers: 退会・停止が失敗するようになったときの 3 行 / all: そのあとに流す、すべて消す SQL
export function undoSteps(): { triggers: string; all: string } {
  const lines = headOf('v2_45_recruitments.sql')
  const triggers = lines.filter((l) => l.startsWith('DROP TRIGGER'))
  const from = lines.findIndex((l) => l.startsWith('DROP TABLE'))
  const to = lines.findIndex((l, i) => i > from && l.startsWith('DROP FUNCTION'))
  const end = lines.findIndex((l, i) => i >= to && l.endsWith(';'))
  if (triggers.length !== 3 || from < 0 || to < 0 || end < 0) throw new Error('v2_45 の戻し方が読めない')
  return { triggers: triggers.join('\n'), all: lines.slice(from, end + 1).join('\n') }
}

// v2_46(手伝いの記録)の戻し方。v2_45 をすべて消す前に流す
export function undoRecords(): string {
  const steps = headOf('v2_46_recruitment_records.sql').filter((l) => /^(DROP FUNCTION|DELETE FROM|ALTER TABLE) .*;$/.test(l))
  if (steps.length !== 4) throw new Error('v2_46 の戻し方が読めない')
  return steps.join('\n')
}

// 前の定義の関数を、字下げも含めてそのまま取り出す
function undoBlock(file: string): string {
  const [, steps] = readFileSync(join(process.cwd(), 'migrations', file), 'utf8').match(/--   戻す SQL はここから\n([\s\S]*?)--   戻す SQL はここまで/) ?? []
  if (!steps) throw new Error(`${file} の戻し方が読めない`)
  return steps.replace(/^--(?: {5})?/gm, '')
}
// v2_47(主担当の引き継ぎの知らせ)・v2_50(知らせが重ならないようにする)・v2_51(契約の終わりと申し込み)・v2_52(会社の一覧)・v2_53(届いたことを見せた印)の戻し方
export const undoContributionsSeen = () => undoBlock('v2_53_contributions_seen.sql')
export const undoCompanyListings = () => undoBlock('v2_52_company_listings.sql')
export const undoLeadNotices = () => undoBlock('v2_47_lead_notices.sql')
export const undoNoticesOnce = () => undoBlock('v2_50_notices_once.sql')
export const undoContractEnd = () => undoBlock('v2_51_contract_end.sql')

// v2_48(運営が団体に伝えたことの知らせ)の戻し方
export function undoReferralNotice(): string {
  const steps = headOf('v2_48_referral_told_notice.sql').filter((l) => /^ALTER TABLE .*;$/.test(l))
  if (steps.length !== 1) throw new Error('v2_48 の戻し方が読めない')
  return steps[0]
}

// v2_49(解決のあとの経過)の戻し方
export function undoOutcomes(): string {
  const steps = headOf('v2_49_case_outcomes.sql').filter((l) => /^(DELETE FROM|ALTER TABLE) .*;$/.test(l))
  if (steps.length !== 3) throw new Error('v2_49 の戻し方が読めない')
  return steps.join('\n')
}
