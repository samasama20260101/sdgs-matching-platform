// わたしの社会貢献と証明の画面が読む API の形
import { apiFetch } from '@/lib/client/api'
import type { CertificateRecord } from '@/lib/domain/contributionRecord'
import type { RecordSummary } from '@/lib/domain/score'

export type ContributionsPayload = {
  summary: RecordSummary
  thanksWords: Record<string, number>
  // 2段階認証がまだで、伏せている指標がある
  indicatorsHidden: boolean
  records: { kind: 'RESOLVED' | 'THANKS'; at: string; organization: string | null; indicatorCount: number }[]
  // 解決した記録がないときは null
  certificate: CertificateRecord | null
}

export const fetchContributions = () => apiFetch<ContributionsPayload>('/api/support/contributions')
