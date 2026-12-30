// わたしの社会貢献と証明の画面が読む API の形
import { apiFetch } from '@/lib/client/api'
import { getPathname } from '@/i18n/navigation'
import { recordPath, type CertificateRecord } from '@/lib/domain/contributionRecord'
import type { Light, Unseen } from '@/lib/domain/lights'
import type { RecordSummary } from '@/lib/domain/score'

export type ContributionsPayload = {
  // 解決に関わった相談 1 件ずつ(古い順、全件)と、まだ画面で見せていない分
  lights: Light[]
  unseen: Unseen
  summary: RecordSummary
  thanksWords: Record<string, number>
  // 手伝いに参加した回数(#242)
  helped: number
  // 解決した記録も手伝いの記録もないときは null
  certificate: CertificateRecord | null
}

export const fetchContributions = () => apiFetch<ContributionsPayload>('/api/support/contributions')
// 見せ終えた印を進める。届かなくても画面は止めない(次に開いたとき、もう一度見せる)。画面を離れても送り終える
export const markArrivalSeen = (until: number): Promise<void> => apiFetch('/api/support/contributions/seen', { method: 'POST', json: { until }, keepalive: true }).then(() => undefined, () => undefined)

// 記録の公開。token = 公開ページの URL の番号(公開していないときは null)
export type RecordState = { hasRecord: boolean; token: string | null }
export const fetchRecordState = () => apiFetch<RecordState>('/api/me/record')

// 公開する・止める。応答を受け取れなかっただけで済んでいることがあるので、失敗したら今の状態を読み直して確かめる
export async function publishRecord(): Promise<string> {
  try {
    return (await apiFetch<{ token: string }>('/api/me/record/publication', { method: 'PUT' })).token
  } catch (e) {
    const now = await fetchRecordState().catch(() => null)
    if (now?.token) return now.token
    throw e
  }
}
export async function stopPublishing(): Promise<void> {
  try {
    await apiFetch('/api/me/record/publication', { method: 'DELETE' })
  } catch (e) {
    const now = await fetchRecordState().catch(() => null)
    if (now?.token !== null) throw e
  }
}

export const recordUrl = (token: string, locale: string): string => `${window.location.origin}${getPathname({ href: recordPath(token), locale })}`
