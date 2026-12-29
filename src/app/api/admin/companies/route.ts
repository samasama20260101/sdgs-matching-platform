// 運営｜相談の提案に出す会社の一覧(#207)。GET ?state=SHOWN|HIDDEN|UNLISTED&service=&area=&q=会社名の一部&offset= → 50 件ずつ
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { companyListingsEnabled } from '@/lib/companyListingsEnabled'
import { isCompanyArea, isCompanyServiceKey } from '@/lib/domain/companyServices'
import { COMPANY_PAGE, COMPANY_STATES, listCompanies } from '@/lib/server/companyListings'

export async function GET(request: Request) {
  if (!companyListingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const params = new URL(request.url).searchParams
  const service = params.get('service')
  const area = params.get('area')
  const offset = Math.min(Math.max(0, Number.parseInt(params.get('offset') ?? '0', 10) || 0), 100_000)
  try {
    const companies = await listCompanies({
      state: COMPANY_STATES.find((s) => s === params.get('state')) ?? 'SHOWN',
      service: isCompanyServiceKey(service) ? service : null,
      area: isCompanyArea(area) ? area : null,
      name: (params.get('q') ?? '').trim().slice(0, 100),
      offset,
    })
    return NextResponse.json({ companies, nextOffset: companies.length === COMPANY_PAGE ? offset + COMPANY_PAGE : null })
  } catch (e) {
    console.error('[api/admin/companies]', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
