// 支える｜手伝いの募集に応募した人の顔写真(#242)。読めるのは、募集した支援団体の今のメンバーだけ。写しではなく、今載せている写真を返す。
// 見られない・載せていない・応募がないは、どれも同じ 404
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { facePhotoResponse } from '@/lib/server/facePhotos'
import { photoOfApplicant } from '@/lib/server/individualIdentity'
import { closedResponse, loadRecruitment, requireRecruiter, serverError } from '@/lib/server/recruitments'

// ない応募の番号でも、同じ関門を通して同じ答えにする
const NOBODY = '00000000-0000-4000-8000-000000000000'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const closed = closedResponse()
  if (closed) return closed
  const { id } = await params
  try {
    const { data, error } = isUuid(id) ? await supabaseAdmin.from('recruitment_applications').select('recruitment_id').eq('id', id).maybeSingle() : { data: null, error: null }
    if (error) throw error
    const row = data ? await loadRecruitment(data.recruitment_id as string) : null
    const auth = await requireRecruiter(request, row?.organization_id ?? NOBODY)
    if ('response' in auth) return auth.response
    return facePhotoResponse(await photoOfApplicant(auth.organizationId, id))
  } catch (e) {
    return serverError('photo', e)
  }
}
