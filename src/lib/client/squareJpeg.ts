'use client'

// 選んだ写真を、真ん中の正方形に切り抜いて 512px の JPEG に描き直す(支援団体の写真と、個人の支え手の顔写真)。
// 撮った場所などの付帯情報は、描き直しで落ちる(サーバーでも確かめて外す。src/lib/domain/supporterPhoto.ts)
import { SUPPORTER_PHOTO_MIN_SOURCE, SUPPORTER_PHOTO_SIZE, centerSquareCrop } from '@/lib/domain/supporterPhoto'

export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif'

export class TooSmall extends Error {}

export async function toSquareJpeg(file: File): Promise<Blob> {
  // 写真の向き(スマホの縦横の情報)に合わせて読み込む
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    if (Math.min(bitmap.width, bitmap.height) < SUPPORTER_PHOTO_MIN_SOURCE) throw new TooSmall()
    const { sx, sy, side } = centerSquareCrop(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = SUPPORTER_PHOTO_SIZE
    canvas.height = SUPPORTER_PHOTO_SIZE
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    // 透明な部分のあるロゴ(PNG)は白の上に置く
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, SUPPORTER_PHOTO_SIZE, SUPPORTER_PHOTO_SIZE)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, SUPPORTER_PHOTO_SIZE, SUPPORTER_PHOTO_SIZE)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.88))
  } finally {
    bitmap.close()
  }
}
