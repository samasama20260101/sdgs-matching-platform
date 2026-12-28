// 個人の支え手が、自分の顔写真を見る・載せる・替える・外す(#178 の 2。任意。支え手向け利用規約 第1条12項)。
// 載せるときだけ、支える側の関門(支え手の登録・18歳以上・規約への同意)を通す。見る・外すのは、本人ならいつでもできる(外すのは、規約に同意し直していなくてもできる)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireFace } from '@/lib/server/supportAuth'
import { facePhotoResponse, removeFacePhoto, saveFacePhoto } from '@/lib/server/facePhotos'
import { photoFailureResponse, readPhotoUpload } from '@/lib/server/photoUpload'

export async function GET(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'] })
  if ('response' in auth) return auth.response
  return facePhotoResponse(auth.appUser.id)
}

export async function POST(request: Request) {
  const auth = await requireFace(request, 'individual')
  if ('response' in auth) return auth.response
  if (auth.rf.face.kind !== 'INDIVIDUAL' || !auth.rf.face.profileActive) return NextResponse.json({ error: 'Forbidden', code: 'SUSPENDED' }, { status: 403 })
  const upload = await readPhotoUpload(request)
  if ('response' in upload) return upload.response
  const result = await saveFacePhoto(auth.userId, upload.bytes)
  if (!result.ok) return photoFailureResponse(result)
  await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.userId, action: 'supporter.photo_update', target_table: 'supporter_profiles', target_id: auth.userId, metadata: {} })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const result = await removeFacePhoto(auth.appUser.id)
  if (!result.ok) return photoFailureResponse(result)
  if (result.removed) await supabaseAdmin.from('audit_logs').insert({ actor_user_id: auth.appUser.id, action: 'supporter.photo_remove', target_table: 'supporter_profiles', target_id: auth.appUser.id, metadata: {} })
  return NextResponse.json({ ok: true })
}
