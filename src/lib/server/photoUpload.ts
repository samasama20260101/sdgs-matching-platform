import 'server-only'

// 写真を受け取る API の、受け取り方と断り方(支援団体の写真 #178・個人の支え手の顔写真)
import { NextResponse } from 'next/server'
import { SUPPORTER_PHOTO_MAX_BYTES } from '@/lib/domain/supporterPhoto'
import type { SavePhotoResult } from './supporterPhotos'

const tooLarge = () => ({ response: NextResponse.json({ error: '写真が大きすぎます', code: 'TOO_LARGE' }, { status: 413 }) })

export async function readPhotoUpload(request: Request): Promise<{ bytes: Uint8Array } | { response: NextResponse }> {
  // 本文を読む前に大きさを見る(フォームの区切りの分だけ余裕を持たせる)
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > SUPPORTER_PHOTO_MAX_BYTES + 64 * 1024) return tooLarge()
  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof Blob)) return { response: NextResponse.json({ error: '写真を選んでください', code: 'INVALID' }, { status: 400 }) }
  if (file.size > SUPPORTER_PHOTO_MAX_BYTES) return tooLarge()
  return { bytes: new Uint8Array(await file.arrayBuffer()) }
}

export function photoFailureResponse(result: Extract<SavePhotoResult, { ok: false }>): NextResponse {
  if (result.code === 'INVALID_IMAGE') return NextResponse.json({ error: '写真を読み取れませんでした', code: 'INVALID_IMAGE', reason: result.reason }, { status: 400 })
  if (result.code === 'NOT_FOUND') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (result.code === 'CONFLICT') return NextResponse.json({ error: 'ほかの操作と重なりました。もう一度お試しください', code: 'CONFLICT' }, { status: 409 })
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}
