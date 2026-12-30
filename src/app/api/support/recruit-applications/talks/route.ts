// 支える｜手伝いの募集のやりとりの一覧(#242)。?face=individual(自分の応募)か org:<id>(その団体の募集)。1 通でも書いたものだけを、新しい順に
import { NextResponse } from 'next/server'
import { NOBODY, requireApplicant, requireRecruiter, serverError } from '@/lib/server/recruitments'
import { listTalks } from '@/lib/server/recruitmentThread'

export async function GET(request: Request) {
  const face = new URL(request.url).searchParams.get('face')
  try {
    if (face === 'individual') {
      const auth = await requireApplicant(request)
      return 'response' in auth ? auth.response : NextResponse.json({ talks: await listTalks({ side: 'PERSON', userId: auth.userId }) })
    }
    const auth = await requireRecruiter(request, face?.startsWith('org:') ? face.slice(4) : NOBODY)
    return 'response' in auth ? auth.response : NextResponse.json({ talks: await listTalks({ side: 'ORGANIZATION', userId: auth.userId, organizationId: auth.organizationId }) })
  } catch (e) {
    return serverError('talks', e)
  }
}
