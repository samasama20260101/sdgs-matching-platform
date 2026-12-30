// src/app/api/admin/news/link-preview/route.ts
// 管理者: 「見え方を確認」でリンク先のカード(画像・タイトル・説明)を出すための情報を取る。公開ページと同じ取得の仕組みを使う。
// 記事がまだ公開されていないので、画像はこのサーバーが読んで、中身ごと(data:)返す。運営の端末から外のサイトを直接読ませない(#224)
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/api/auth'
import { fetchLinkImage } from '@/lib/news/linkImage'
import { fetchLinkPreview } from '@/lib/news/linkPreview'

export async function POST(request: Request) {
  const auth = await requireAdmin(request)
  if ('response' in auth) return auth.response

  let body: { url?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'リクエストの形式が不正です' }, { status: 400 })
  }
  if (typeof body.url !== 'string' || !body.url.trim() || body.url.length > 2000) {
    return NextResponse.json({ error: 'URL が不正です' }, { status: 400 })
  }
  const preview = await fetchLinkPreview(body.url.trim())
  const image = preview.image ? await fetchLinkImage(preview.image) : null
  return NextResponse.json({ preview: { ...preview, image: image && `data:${image.type};base64,${Buffer.from(image.bytes).toString('base64')}` } })
}
