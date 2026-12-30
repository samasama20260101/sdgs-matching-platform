// 支える｜相談をさがす(盤 22)。?face=org:<id>|individual&subject=PERSON|COMPANY|COMMUNITY&category=1..17&local=1&involvement=all|notOffered|mine&offset=<件数>
import { NextResponse } from 'next/server'
import { requireFace } from '@/lib/server/supportAuth'
import { findCases } from '@/lib/server/supportCases'
import { isAreaSubject } from '@/lib/domain/supportAreas'

export async function GET(request: Request) {
  const url = new URL(request.url)
  const auth = await requireFace(request, url.searchParams.get('face'))
  if ('response' in auth) return auth.response
  const cat = Number(url.searchParams.get('category'))
  const subject = url.searchParams.get('subject')
  const involvement = url.searchParams.get('involvement')
  try {
    const offset = Number(url.searchParams.get('offset'))
    const { items, lockedCount, hasMore, nextOffset } = await findCases(auth.rf, {
      offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
      subject: isAreaSubject(subject) ? subject : null,
      category: Number.isInteger(cat) && cat >= 1 && cat <= 17 ? cat : null,
      localOnly: url.searchParams.get('local') === '1',
      involvement: involvement === 'notOffered' || involvement === 'mine' ? involvement : 'all',
    })
    return NextResponse.json({
      cases: items,
      hasMore,
      nextOffset,
      // 2段階認証がまだで伏せている相談の数。絞り込みによらず同じ数を返す(頁ごとの数ではない)
      lockedCount,
      face: { label: auth.rf.label, kind: auth.rf.face.kind, phoneVerified: auth.rf.phoneVerified, approved: auth.rf.face.kind === 'ORGANIZATION' ? auth.rf.face.organizationApproved : true, coordinator: auth.rf.isCoordinator },
    })
  } catch (e) {
    console.error('[api/support/cases]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
