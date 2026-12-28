// 申し出の決まり(盤 14・15)。1件の相談に支え手は3者まで。最初に選んだ1者が中心になって進める。
// 中心が抜けたら、残った支え手のうち、いちばん早く選ばれた1者に移る(DB の settle_case_leads、migrations/v2_41)
// 中心の支え手は、相談した人の同意を得て、ほかの支え手を招ける(招かれた側は INVITED → 相談した人が同意すると ACCEPTED)
export const MAX_SUPPORTERS_PER_CASE = 3
export const OFFER_MESSAGE_MAX = 1000

// 前の主担当から引き継いで、いま主担当の支え手が、引き継いだ時刻。はじめから主担当だった人・主担当でない人は null。
// 抜けたあとに選び直された申し出には、前の引き継ぎの時刻が残っているので、選ばれた時刻よりあとのものだけを使う(DB の take_lead_notices と同じ)
export function leadHandedAt(offer: { status: string; accepted_order: number | null; accepted_at?: string | null; lead_handed_at?: string | null }): string | null {
  if (offer.status !== 'ACCEPTED' || offer.accepted_order !== 1 || !offer.lead_handed_at) return null
  return offer.accepted_at && Date.parse(offer.accepted_at) >= Date.parse(offer.lead_handed_at) ? null : offer.lead_handed_at
}

// ホームに「主担当になりました」と出す日数。見たかどうかは記録せず、日がたてば消える
const NEW_LEAD_DAYS = 7
export const isNewLead = (handedAt: string | null, nowMs: number): boolean => handedAt !== null && nowMs - Date.parse(handedAt) < NEW_LEAD_DAYS * 24 * 3_600_000

// 見送り(DECLINED)のうち、招かれた団体が自分で断ったものか。memberIds: その団体のメンバー(抜けた人も含む)。
// 断った人が退会していると(null)分からないので、相談者の見送りとして扱う
export function declinedOwnInvitation(offer: { status: string; invited_by_offer_id: string | null; declined_by_user_id?: string | null }, memberIds: ReadonlySet<string>): boolean {
  return offer.status === 'DECLINED' && offer.invited_by_offer_id !== null && Boolean(offer.declined_by_user_id) && memberIds.has(offer.declined_by_user_id as string)
}

// ありがとう(相談した人が解決を確定するときに贈る言葉。いくつ選んでも1回のありがとうとして数える、11/5)
export const THANKS_WORDS = ['very_satisfied', 'quick_response', 'sincere_support', 'problem_solved', 'grateful_partner'] as const
export type ThanksWord = (typeof THANKS_WORDS)[number]

export function sanitizeThanks(value: unknown): ThanksWord[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((v): v is ThanksWord => typeof v === 'string' && (THANKS_WORDS as readonly string[]).includes(v)))]
}
