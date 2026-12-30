import 'server-only'

// 個人の支え手の本名と顔写真を、だれに見せるか(#178 の 2。支え手向け利用規約 第1条11項・12項、プライバシーポリシー 第4条4項)。
// 顔写真を見られるのは、その相談で本名を見ている人だけ。相談に入れるか(resolveCaseAccess)を先に確かめてから、ここを通す。
//   相談する側: 届いている申し出・選んだ支え手(offersShownToConsultee)と、やりとりに本名で書いた支え手
//   一緒に進める支え手: やりとりに本名で書いた支え手
//   ほかに見られるのは、本人(/api/support/profile/photo)と運営(/api/admin/supporters/[userId]/photo)だけ
//   手伝いの募集(#242): 応募先の支援団体の今のメンバー(photoOfApplicant)。公開のページ・一覧・メール・運営への知らせには出さない
import { supabaseAdmin } from '@/lib/supabase/server'
import { namesIndividual, showsOfferToConsultee } from '@/lib/domain/individualName'
import { applicantPhotoShown, type ApplicationStatus } from '@/lib/domain/recruitment'
import type { CaseAccess } from './caseAccess'
import { withoutUnchoosable, type OfferedBy } from './offerStanding'

// 相談する側に出す申し出だけを残す。相談の画面(consulteeView.ts)と顔写真の両方で使う
export async function offersShownToConsultee<T extends OfferedBy & { status: string }>(caseStatus: string, offers: readonly T[]): Promise<T[]> {
  const choosable = new Set(await withoutUnchoosable(offers.filter((o) => showsOfferToConsultee(caseStatus, o.status, true))))
  return offers.filter((o) => showsOfferToConsultee(caseStatus, o.status, choosable.has(o)))
}

// 申し出た個人の支え手の本名を、この人に見せているか。見せていれば、その支え手の利用者の id を返す
export async function namedIndividual(access: CaseAccess, offerId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('offers')
    .select('id, case_id, supporter_kind, supporter_user_id, supporter_organization_id, status')
    .eq('id', offerId)
    .eq('case_id', access.caseRow.id)
    .eq('supporter_kind', 'INDIVIDUAL')
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const offer = data as OfferedBy & { status: string }
  if (access.role === 'CONSULTEE' && (await offersShownToConsultee(access.caseRow.status, [offer])).length > 0) return offer.supporter_user_id
  return (await wroteWithName(access.caseRow.id, offer.supporter_user_id)) ? offer.supporter_user_id : null
}

async function wroteWithName(caseId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('messages')
    .select('message_type, sender_role_snapshot, sender_organization_id, sender_display_name_snapshot')
    .eq('case_id', caseId)
    .eq('sender_user_id', userId)
    .eq('message_type', 'USER')
    .eq('sender_role_snapshot', 'SUPPORTER')
    .is('sender_organization_id', null)
    .not('sender_display_name_snapshot', 'is', null)
    .limit(1)
  if (error) throw error
  return (data ?? []).some(namesIndividual)
}

// 手伝いの募集に応募した人の顔写真を、この団体に見せているか。見せていれば、その人の利用者の id を返す。
// 呼ぶ側が、その団体の今のメンバーかを先に確かめる(recruitments.ts の requireRecruiter)
export async function photoOfApplicant(organizationId: string, applicationId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('recruitment_applications').select('recruitment_id, user_id, status').eq('id', applicationId).maybeSingle()
  if (error) throw error
  if (!data || !applicantPhotoShown(data.status as ApplicationStatus)) return null
  const { data: own, error: ownError } = await supabaseAdmin.from('recruitments').select('id, erased_at').eq('id', data.recruitment_id).eq('organization_id', organizationId).maybeSingle()
  if (ownError) throw ownError
  // 90 日の片付けが済んだ募集では、名前と一緒に写真も出さない
  return own && own.erased_at === null ? (data.user_id as string) : null
}

// 顔写真を載せている人
export async function withFacePhoto(userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const { data, error } = await supabaseAdmin.from('supporter_profiles').select('user_id, photo_path').in('user_id', [...new Set(userIds)]).not('photo_path', 'is', null)
  if (error) throw error
  return new Set((data ?? []).map((p) => p.user_id as string))
}

// やりとりに本名で書いた支え手のうち、顔写真のある人の、この相談での申し出の id(顔写真を読む API に渡す番号)。
// 利用者の id は画面に渡さない
export async function photoOfferIds(caseId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  const withPhoto = await withFacePhoto(userIds)
  if (withPhoto.size === 0) return new Map()
  const { data, error } = await supabaseAdmin.from('offers').select('id, supporter_user_id').eq('case_id', caseId).eq('supporter_kind', 'INDIVIDUAL').in('supporter_user_id', [...withPhoto])
  if (error) throw error
  return new Map((data ?? []).map((o) => [o.supporter_user_id as string, o.id as string]))
}
