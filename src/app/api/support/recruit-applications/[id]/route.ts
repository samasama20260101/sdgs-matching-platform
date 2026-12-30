// 支える｜自分の応募(#242)。GET: 募集の中身と、団体に渡した写し(プライバシーポリシー 第9条2項)。
// PATCH { action }: WITHDRAW = 返事の前に取り下げる(写しをその場で消す) / CANCEL = 決まった参加を取り消す。
// どれも、規約に同意し直していない人もできる
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { isUuid } from '@/lib/api/validation'
import { applicantPhotoShown, applicationView, talkState } from '@/lib/domain/recruitment'
import { todayInTokyo } from '@/lib/domain/age'
import { withFacePhoto } from '@/lib/server/individualIdentity'
import { tellLeft } from '@/lib/server/recruitmentNotices'
import { callRecruitmentRpc, loadRecruitment, myApplication, recruitmentItems, refuse, regionNames, requireApplicant, revokedHelp, serverError, sharedCopy } from '@/lib/server/recruitments'

const schema = z.object({ action: z.enum(['WITHDRAW', 'CANCEL']) })
type Context = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Context) {
  const { id } = await params
  const auth = await requireApplicant(request)
  if ('response' in auth) return auth.response
  if (!isUuid(id)) return refuse('NOT_FOUND')
  try {
    const mine = await myApplication(auth.userId, { id })
    const row = mine && await loadRecruitment(mine.recruitment_id)
    if (!mine || !row) return refuse('NOT_FOUND')
    const today = todayInTokyo()
    const [[item], regions, withPhoto, revoked] = await Promise.all([recruitmentItems([row], new Map()), regionNames([mine.shared_region_code]), withFacePhoto([auth.userId]), revokedHelp([mine])])
    // 参加が決まった人数は、応募した人にも出さない(募集中の「あとN人」だけ)
    const { issueAreas: _issueAreas, taken: _taken, ...recruitment } = item
    return NextResponse.json({
      id: mine.id,
      view: applicationView({ status: mine.status, cancelledBy: mine.cancelled_by }, { status: row.status, heldOn: row.held_on }, today, revoked.has(mine.id)),
      // 今できること。返事の前の取り下げは、手伝いの日が過ぎてもできる
      canWithdraw: mine.status === 'APPLIED',
      canCancel: mine.status === 'CONFIRMED' && row.held_on >= today,
      shared: sharedCopy(mine, regions),
      // やりとりの欄を出すか(中身は messages の API が返す)
      talk: talkState({ status: mine.status, decidedAt: mine.decided_at, withdrawn: false, erased: row.erased_at !== null }) !== 'NONE',
      // 90 日の片付けが済み、写しとやりとりがない
      erased: row.erased_at !== null,
      photo: applicantPhotoShown(mine.status) && withPhoto.has(auth.userId),
      recruitment,
    })
  } catch (e) {
    return serverError('my application', e)
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params
  const auth = await requireApplicant(request)
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return refuse('INVALID')
  if (!isUuid(id)) return refuse('NOT_FOUND')
  try {
    const mine = await myApplication(auth.userId, { id })
    const row = mine && await loadRecruitment(mine.recruitment_id)
    if (!mine || !row) return refuse('NOT_FOUND')
    const cancel = body.data.action === 'CANCEL'
    const left = callRecruitmentRpc<{ status: string }>('leave_recruitment', { p_application_id: mine.id, p_user_id: auth.userId, p_expected: cancel ? 'CONFIRMED' : 'APPLIED' })
    // 取り下げたことは知らせない(団体の一覧から消えるだけ)。参加が決まっていた人が抜けたら、当日の人数が変わるので知らせる
    if (cancel) after(left.then((r) => ('data' in r ? tellLeft(row) : undefined)).catch((e: unknown) => console.error('[recruitments] notify', e)))
    const result = await left
    return 'response' in result ? result.response : NextResponse.json({ status: result.data.status })
  } catch (e) {
    return serverError('leave', e)
  }
}
