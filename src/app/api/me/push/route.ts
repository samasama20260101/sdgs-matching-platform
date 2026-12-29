// スマホへの通知を受け取る端末(Web Push の宛先)の登録と解除。画面は「マイページ」の「この端末への通知」(src/components/app/PushToggle.tsx)。
//   GET    鍵(公開してよいほう)と、自分の端末の宛先のハッシュ。開いている端末が、この人の登録に入っているかを画面が確かめるため。宛先そのものは返さない
//   POST   この端末を登録し、通知をオンにする
//   DELETE この端末だけ({ endpoint })か、自分の全部({ all: true }。ログアウトのとき)を消す
import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireActiveAppUser } from '@/lib/api/auth'
import { isPushEndpoint } from '@/lib/domain/pushEndpoint'
import { supabaseAdmin } from '@/lib/supabase/server'
import { webPushKeys } from '@/lib/webPushKeys'

// 1 人が登録できる端末の数。超えたら古いものから消す
const MAX_DEVICES = 10

const deviceSchema = z.object({
  endpoint: z.string().refine(isPushEndpoint),
  // P-256 の公開鍵(65 バイト)と、16 バイトの合い言葉。base64url
  p256dh: z.string().regex(/^B[\w-]{86}$/),
  auth: z.string().regex(/^[\w-]{22}$/),
})
const removalSchema = z.union([z.strictObject({ endpoint: z.string().min(1).max(2048) }), z.strictObject({ all: z.literal(true) })])

const invalid = () => NextResponse.json({ error: '入力を確かめてください', code: 'INVALID' }, { status: 400 })
function serverError(error: unknown) {
  console.error('[api/me/push]', error)
  return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
}

export async function GET(request: Request) {
  // ログアウトし忘れた前の人の登録を片付けるのに使うので、規約に同意し直していなくても通す
  const auth = await requireActiveAppUser(request, { allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const keys = webPushKeys()
  if (!keys) return NextResponse.json({ publicKey: null, endpointHashes: [] })
  const { data, error } = await supabaseAdmin.from('push_subscriptions').select('endpoint').eq('user_id', auth.appUser.id)
  if (error) return serverError(error)
  return NextResponse.json({ publicKey: keys.publicKey, endpointHashes: (data ?? []).map((d) => createHash('sha256').update(d.endpoint as string).digest('hex')) })
}

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request)
  if ('response' in auth) return auth.response
  if (!webPushKeys()) return NextResponse.json({ error: 'スマホへの通知は、まだ使えません', code: 'PUSH_UNAVAILABLE' }, { status: 403 })
  const parsed = deviceSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  const userId = auth.appUser.id
  const now = new Date().toISOString()
  // 同じ端末を前に使っていた人の登録は、今の人に付け替える
  const saved = await supabaseAdmin.from('push_subscriptions').upsert({ user_id: userId, ...parsed.data, created_at: now }, { onConflict: 'endpoint' })
  if (saved.error) return serverError(saved.error)
  const { data: devices, error } = await supabaseAdmin.from('push_subscriptions').select('id').eq('user_id', userId).order('created_at', { ascending: false })
  if (error) return serverError(error)
  const old = (devices ?? []).slice(MAX_DEVICES).map((d) => d.id as string)
  if (old.length > 0) {
    const trimmed = await supabaseAdmin.from('push_subscriptions').delete().in('id', old)
    if (trimmed.error) return serverError(trimmed.error)
  }
  const enabled = await supabaseAdmin.from('notification_prefs').upsert({ user_id: userId, push_enabled: true, updated_at: now }, { onConflict: 'user_id' })
  if (enabled.error) return serverError(enabled.error)
  return NextResponse.json({ ok: true })
}

// 止める操作なので、鍵のない環境でも、規約に同意し直していなくても通す
export async function DELETE(request: Request) {
  const auth = await requireActiveAppUser(request, { allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const parsed = removalSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  const userId = auth.appUser.id
  const mine = supabaseAdmin.from('push_subscriptions').delete().eq('user_id', userId)
  const removed = await ('all' in parsed.data ? mine : mine.eq('endpoint', parsed.data.endpoint))
  if (removed.error) return serverError(removed.error)
  const { data: left, error } = await supabaseAdmin.from('push_subscriptions').select('id').eq('user_id', userId).limit(1)
  if (error) return serverError(error)
  if ((left ?? []).length === 0) {
    const off = await supabaseAdmin.from('notification_prefs').update({ push_enabled: false, updated_at: new Date().toISOString() }).eq('user_id', userId)
    if (off.error) return serverError(off.error)
  }
  return NextResponse.json({ ok: true })
}
