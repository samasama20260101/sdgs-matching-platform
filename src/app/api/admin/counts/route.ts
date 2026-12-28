// 運営のホームの道具の札に出す「待っている件数」(画面の見直し 所見 14)。GET → { referrals, vetting, coordinators, indicators, inquiries }
// 団体に伝える相談 = 相談者が「運営から伝えてもらう」を選び、まだ伝えていない団体(団体ごとに 1 件) / 審査 = 申し込み・面談の調整中の団体 / コーディネーター = 確認を待つ契約と、団体への連絡の頼まれごと / 指標の仕分け = 確かめ待ちの指標がある相談 / お問い合わせ = まだ対応していないもの
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { waitingReferrals } from '@/lib/server/referrals'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  const [referrals, vetting, contracts, recruits, indicators, inquiries] = await Promise.all([
    waitingReferrals().then((rows) => ({ count: rows.length, error: null }), (error: unknown) => ({ count: null, error })),
    supabaseAdmin.from('organizations').select('id', { count: 'exact', head: true }).in('vetting_status', ['APPLIED', 'INTERVIEW']).neq('status', 'ARCHIVED'),
    supabaseAdmin.from('coordinator_contracts').select('id, organizations!inner(status)', { count: 'exact', head: true }).eq('status', 'REQUESTED').neq('organizations.status', 'ARCHIVED'),
    supabaseAdmin.from('coordinator_recruits').select('id', { count: 'exact', head: true }).eq('status', 'REQUESTED'),
    supabaseAdmin.rpc('admin_cases_with_proposed_indicators'),
    supabaseAdmin.from('inquiries').select('id', { count: 'exact', head: true }).eq('status', 'OPEN'),
  ])
  const failed = referrals.error ?? vetting.error ?? contracts.error ?? recruits.error ?? indicators.error ?? inquiries.error
  if (failed) {
    console.error('[api/admin/counts]', failed)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
  return NextResponse.json({
    referrals: referrals.count ?? 0,
    vetting: vetting.count ?? 0,
    coordinators: (contracts.count ?? 0) + (recruits.count ?? 0),
    indicators: Number(indicators.data ?? 0),
    inquiries: inquiries.count ?? 0,
  })
}
