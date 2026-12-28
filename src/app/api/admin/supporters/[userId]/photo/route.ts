// 運営｜個人の支え手の顔写真を見る・外す(#178 の 2。不適切な写真のとき。支え手向け利用規約 第1条12項)。本人はあとから別の写真を載せられる。
// 見たことも外したことも audit_logs に残す。見た記録を残せなかったら、写真を返さない(相談の本文と同じ。caseViewLog.ts)
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { isUuid } from '@/lib/api/validation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { facePhotoResponse, removeFacePhoto } from '@/lib/server/facePhotos'
import { photoFailureResponse } from '@/lib/server/photoUpload'

type Context = { params: Promise<{ userId: string }> }

const log = (actor: string, userId: string, action: string) =>
  supabaseAdmin.from('audit_logs').insert({ actor_user_id: actor, action, target_table: 'supporter_profiles', target_id: userId, metadata: {} })

export async function GET(request: Request, { params }: Context) {
  const { userId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await log(auth.appUser.id, userId, 'admin.supporter_photo_view')
  if (error) return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  return facePhotoResponse(userId)
}

export async function DELETE(request: Request, { params }: Context) {
  const { userId } = await params
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response
  if (!isUuid(userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const result = await removeFacePhoto(userId)
  if (!result.ok) return photoFailureResponse(result)
  if (result.removed) await log(auth.appUser.id, userId, 'admin.supporter_photo_remove')
  return NextResponse.json({ ok: true })
}
