// 支える｜手伝いの募集の詳細(#242)。個人の支え手だけ。募集中でない物は、応募した人にだけ返す(自分の応募の画面から開く)。
// share: 応募すると団体に伝わる物を、応募の前に本人に見せるための、今の登録の中身
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { matchesSkills } from '@/lib/domain/recruitment'
import { withFacePhoto } from '@/lib/server/individualIdentity'
import { loadRecruitment, myApplication, recruitmentCounts, recruitmentItems, refuse, regionNames, requirePerson, serverError } from '@/lib/server/recruitments'
import { myOrgRole } from '@/lib/server/orgAccess'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requirePerson(request)
  if ('response' in auth) return auth.response
  try {
    const row = await loadRecruitment(id)
    if (!row) return refuse('NOT_FOUND')
    const [[{ issueAreas, ...recruitment }], mine] = await Promise.all([
      recruitmentCounts([row.id]).then((counts) => recruitmentItems([row], counts)),
      myApplication(auth.userId, { recruitment_id: row.id }),
    ])
    if (recruitment.phase !== 'OPEN' && !mine) return refuse('NOT_FOUND')
    const [{ data: profile, error }, withPhoto, role, { data: prefs, error: prefsError }] = await Promise.all([
      supabaseAdmin.from('supporter_profiles').select('real_name, skill_areas, region_country, region_code, remote_ok').eq('user_id', auth.userId).single(),
      withFacePhoto([auth.userId]),
      myOrgRole(auth.userId, row.organization_id),
      supabaseAdmin.from('notification_prefs').select('email_enabled').eq('user_id', auth.userId).maybeSingle(),
    ])
    if (error || prefsError) throw error ?? prefsError
    const code = profile.region_code as string | null
    return NextResponse.json({
      recruitment,
      match: matchesSkills(auth.rf.areas, issueAreas),
      application: mine ? { id: mine.id, status: mine.status } : null,
      ownOrganization: role !== null,
      phoneVerified: auth.rf.phoneVerified,
      // 「メール」の通知がオフの人(既定)には、応募の欄で、結果をメールで受け取るかを聞く
      mailOff: prefs?.email_enabled !== true,
      share: {
        name: profile.real_name as string,
        photo: withPhoto.has(auth.userId),
        skillAreas: (profile.skill_areas as string[] | null) ?? [],
        region: { country: profile.region_country as string, code, name: code ? (await regionNames([code])).get(code) ?? null : null },
        remoteOk: Boolean(profile.remote_ok),
      },
    })
  } catch (e) {
    return serverError('detail', e)
  }
}
