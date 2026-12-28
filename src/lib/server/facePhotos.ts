import 'server-only'

// 個人の支え手の顔写真(#178 の 2)を置く・外す・返す。見せてよい人かは、呼ぶ側の API が先に確かめる(individualIdentity.ts)。
// 前の写真は、DB の trigger(migrations/v2_43)が消すファイルの控えに入れる。退会・支え手の登録の取りやめで行が消えたときも同じ
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { FACE_PHOTO_BUCKET, facePhotoPath, isFacePhotoPathOf } from '@/lib/domain/facePhoto'
import { inspectSupporterPhoto } from '@/lib/domain/supporterPhoto'
import type { SavePhotoResult } from './supporterPhotos'
import { removeFileNow, reserveFile } from './pendingFiles'

type Failure = Extract<SavePhotoResult, { ok: false }>

async function currentPath(userId: string): Promise<{ found: boolean; path: string | null; failed: boolean }> {
  const { data, error } = await supabaseAdmin.from('supporter_profiles').select('photo_path').eq('user_id', userId).maybeSingle()
  if (error) console.error('[facePhotos] read:', error.code)
  return { found: Boolean(data), path: (data?.photo_path as string | null | undefined) ?? null, failed: Boolean(error) }
}

// 読んだときのままのときだけ書き換える(同時に 2 つ送られても、片方の写真が宙に浮かないように)
async function setPath(userId: string, before: string | null, next: string | null): Promise<Failure | null> {
  const update = supabaseAdmin.from('supporter_profiles').update({ photo_path: next }).eq('user_id', userId)
  const { data, error } = await (before === null ? update.is('photo_path', null) : update.eq('photo_path', before)).select('user_id')
  if (error) console.error('[facePhotos] update:', error.code)
  return error ? { ok: false, code: 'FAILED' } : (data ?? []).length === 0 ? { ok: false, code: 'CONFLICT' } : null
}

export async function saveFacePhoto(userId: string, raw: Uint8Array): Promise<{ ok: true } | Failure> {
  const inspected = inspectSupporterPhoto(raw)
  if (!inspected.ok) return { ok: false, code: 'INVALID_IMAGE', reason: inspected.reason }
  const before = await currentPath(userId)
  if (before.failed) return { ok: false, code: 'FAILED' }
  if (!before.found) return { ok: false, code: 'NOT_FOUND' }

  const path = facePhotoPath(userId, randomUUID())
  if (!(await reserveFile(FACE_PHOTO_BUCKET, path))) return { ok: false, code: 'FAILED' }
  const { error } = await supabaseAdmin.storage.from(FACE_PHOTO_BUCKET).upload(path, inspected.bytes, { contentType: 'image/jpeg', cacheControl: '0', upsert: false })
  if (error) {
    console.error('[facePhotos] upload:', error.message)
    return { ok: false, code: 'FAILED' }
  }
  const failure = await setPath(userId, before.path, path)
  // 書き換えられたか分からない失敗(FAILED)では消さない。結び付いていなければ、控えに残っているので毎日の処理が消す
  if (failure?.code === 'CONFLICT') await removeFileNow(FACE_PHOTO_BUCKET, path)
  if (failure) return failure
  if (before.path) await removeFileNow(FACE_PHOTO_BUCKET, before.path)
  return { ok: true }
}

export async function removeFacePhoto(userId: string): Promise<{ ok: true; removed: boolean } | Failure> {
  const before = await currentPath(userId)
  if (before.failed) return { ok: false, code: 'FAILED' }
  if (before.path === null) return { ok: true, removed: false }
  const failure = await setPath(userId, before.path, null)
  if (failure) return failure
  await removeFileNow(FACE_PHOTO_BUCKET, before.path)
  return { ok: true, removed: true }
}

const notFound = () => Response.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

// 写真そのものを返す。見せてよい人がいない(userId が null)・写真がないは、どれも同じ 404。途中の保存にもブラウザの保存にも残させない
export async function facePhotoResponse(userId: string | null): Promise<Response> {
  if (userId === null) return notFound()
  const { path, failed } = await currentPath(userId)
  if (failed) return Response.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  if (!isFacePhotoPathOf(path, userId)) return notFound()
  const { data, error } = await supabaseAdmin.storage.from(FACE_PHOTO_BUCKET).download(path)
  if (error || !data) {
    console.error('[facePhotos] download:', error?.message)
    return notFound()
  }
  return new Response(await data.arrayBuffer(), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' } })
}
