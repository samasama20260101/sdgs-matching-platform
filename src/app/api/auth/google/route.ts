// Google のボタン(Google Identity Services、#183)が ID トークンを POST してくる先。
// ログインの処理は画面(/auth/callback)が Supabase と行うので、ここは形を確かめて渡すだけ。トークンは保存せず、ログにも出さない。
// ほかのサイト(accounts.google.com)からの POST なので、SameSite=Lax の Cookie は届かない(src/proxy.ts の Staging の入口パスワードを通す所も見る)
import { NextRequest } from 'next/server'
import { googleReceiverRedirect } from '@/lib/domain/googleLogin'

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null)
  const location = googleReceiverRedirect({
    credential: form?.get('credential'),
    csrfBody: form?.get('g_csrf_token'),
    csrfCookie: request.cookies.get('g_csrf_token')?.value ?? null,
  })
  // 303: 次は GET で開かせる
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } })
}
