// 支える｜手伝いの募集に応募する(#242)。渡すのは、本名と、本人が選んだ項目だけ(支え手向け利用規約 第5条2項)。
// 写しは DB が支え手の登録から作り(apply_to_recruitment)、画面から本名などの中身を受け取らない。もう応募してあれば、今の応募を返す
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { APPLICATION_NOTE_MAX, cleanText } from '@/lib/domain/recruitment'
import { supabaseAdmin } from '@/lib/supabase/server'
import { allowedByRateLimit } from '@/lib/server/rateLimit'
import { tellApplied } from '@/lib/server/recruitmentNotices'
import { callRecruitmentRpc, loadRecruitment, myApplication, refuse, requirePerson, serverError } from '@/lib/server/recruitments'

const schema = z.object({
  shareSkills: z.boolean(), shareRegion: z.boolean(), shareRemote: z.boolean(),
  note: z.string().max(APPLICATION_NOTE_MAX * 4).nullish(),
  // 結果や中止をメールで受け取る(本人の「メール」の通知をオンにする)
  mail: z.boolean().optional(),
})
// 応募が済んだあとに変える。変えられなくても応募は残るので、変えられなかったことを画面に返す
async function turnOnMail(userId: string): Promise<boolean> {
  const { error } = await supabaseAdmin.from('notification_prefs').upsert({ user_id: userId, email_enabled: true, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) console.error('[recruitments] mail setting', error)
  return !error
}

type Applied = { application_id: string; status: string; repeated: boolean }

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await requirePerson(request)
  if ('response' in auth) return auth.response
  const body = schema.safeParse(await request.json().catch(() => null))
  if (!body.success) return refuse('INVALID')
  const { shareSkills, shareRegion, shareRemote } = body.data
  const note = body.data.note?.trim() ? cleanText(body.data.note, APPLICATION_NOTE_MAX, true) : ''
  if (note === null) return refuse('INVALID')
  try {
    const row = await loadRecruitment(id)
    if (!row) return refuse('NOT_FOUND')
    // 受け付け済みの応募は、回数の上限で断らない
    const mine = await myApplication(auth.userId, { recruitment_id: row.id })
    if (mine && (mine.status === 'APPLIED' || mine.status === 'CONFIRMED')) return NextResponse.json({ id: mine.id, status: mine.status, mailSaved: body.data.mail ? await turnOnMail(auth.userId) : true })
    if (!(await allowedByRateLimit({ bucket: 'recruit-apply', windowSeconds: 24 * 60 * 60, max: 20 }, auth.userId, true))) return refuse('RATE_LIMIT')
    const applied = callRecruitmentRpc<Applied>('apply_to_recruitment', {
      p_recruitment_id: row.id, p_user_id: auth.userId, p_share_skills: shareSkills, p_share_region: shareRegion, p_share_remote: shareRemote, p_note: note || null,
    })
    // 保存を待つ前に after に渡す(応答が途中で止まっても、団体に知らせる。submission.ts の insertOnce と同じ)
    after(applied.then((r) => ('data' in r && !r.data.repeated ? tellApplied(row) : undefined)).catch((e: unknown) => console.error('[recruitments] notify', e)))
    const result = await applied
    if ('response' in result) return result.response
    const mailSaved = body.data.mail ? await turnOnMail(auth.userId) : true
    return NextResponse.json({ id: result.data.application_id, status: result.data.status, mailSaved })
  } catch (e) {
    return serverError('apply', e)
  }
}
