// 接続元の国(ログインの前に「LINEでログイン」を出すかを決めるため、#181)。国の 2 文字だけを返し、何も保存しない。
// Workers は Cloudflare が付ける国(request.cf.country)、Vercel は x-vercel-ip-country。分からなければ null
import { getCloudflareContext } from '@opennextjs/cloudflare'
import { NextResponse } from 'next/server'

async function cloudflareCountry(): Promise<string | null> {
  try {
    const { cf } = await getCloudflareContext({ async: true })
    const country = (cf as { country?: unknown } | undefined)?.country
    return typeof country === 'string' ? country : null
  } catch {
    return null
  }
}

export async function GET(request: Request) {
  const raw = (await cloudflareCountry())
    ?? request.headers.get('cf-ipcountry')
    ?? request.headers.get('x-vercel-ip-country')
  const country = raw && /^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null
  return NextResponse.json({ country }, { headers: { 'Cache-Control': 'private, no-store' } })
}
