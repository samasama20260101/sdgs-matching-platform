// LINE に入り直したあとの仕上げ(#181)。/auth/line の画面が LINE から受け取った code と state を送ってくる。
// コードを本人のアクセストークンに替え、LINE の ID がこのアカウントにつながっている LINE と同じときだけ、
//   - unlink: LINE を外してから権限を取り消す
//   - withdraw: 退会してから権限を取り消し、Auth のアカウントを消す
// アクセストークンは保存しない。違う LINE で入り直したときは何もしない(その LINE の権限も取り消さない。ほかの人のアカウントかもしれない)
import { NextResponse } from 'next/server'
import { requireActiveAppUser } from '@/lib/api/auth'
import { canUnlinkLine, lineIdentityOf, verifyLineReauthState } from '@/lib/domain/lineLogin'
import { withdrawErasure } from '@/lib/domain/withdraw'
import { deauthorizeLineUser, exchangeLineCode, lineConfig, reauthRedirectUri, reauthSigningKey } from '@/lib/server/lineAuth'
import { finishWithdraw, startWithdraw, successorsSchema } from '@/lib/server/withdraw'
import { supabaseAdmin } from '@/lib/supabase/server'

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ error, code }, { status })
}

// 本人のトークンで identity を外す(Supabase の画面側の unlinkIdentity と同じ API。手動のつなぎ・外しが有効なときだけ通る)
async function unlinkIdentity(userToken: string, identityId: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) return false
  const res = await fetch(`${url}/auth/v1/user/identities/${encodeURIComponent(identityId)}`, {
    method: 'DELETE',
    headers: { apikey: anonKey, Authorization: `Bearer ${userToken}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) console.error('[line] unlink failed', res.status, await res.text().catch(() => ''))
  return res.ok
}

export async function POST(request: Request) {
  const auth = await requireActiveAppUser(request, { roles: ['PERSON'], allowOutdatedConsent: true })
  if ('response' in auth) return auth.response
  const body = (await request.json().catch(() => null)) as { code?: unknown; state?: unknown; successors?: unknown } | null
  if (typeof body?.code !== 'string' || !body.code || typeof body.state !== 'string') return fail(400, 'INVALID', '入力を確かめてください')
  // 退会の画面で選んだ次の管理の人(団体の id → 所属の id)
  const successors = successorsSchema.safeParse(body.successors)
  if (!successors.success) return fail(400, 'INVALID', '入力を確かめてください')

  const config = lineConfig()
  if (!config) return fail(404, 'LINE_DISABLED', 'LINE は使えません')
  const state = await verifyLineReauthState(body.state, reauthSigningKey(config), Math.floor(Date.now() / 1000))
  // 期限切れ・改ざん・別の人が始めた入り直し
  if (!state || state.uid !== auth.authUser.id) return fail(400, 'LINE_STATE', 'もう一度はじめからお試しください')

  const linked = lineIdentityOf(auth.authUser.identities)
  if (!linked) return fail(409, 'LINE_NOT_LINKED', 'LINE がつながっていません')

  const exchanged = await exchangeLineCode(config, body.code, reauthRedirectUri(new URL(request.url).origin))
  if (!exchanged) return fail(400, 'LINE_FAILED', 'LINE で確かめられませんでした')
  if (exchanged.sub !== linked.sub) return fail(409, 'LINE_MISMATCH', 'つながっている LINE と違う LINE で入りました')

  if (state.action === 'unlink') {
    const providers = (auth.authUser.identities ?? []).map((i) => i.provider)
    if (!canUnlinkLine(providers)) return fail(409, 'LAST_METHOD', 'ほかのログインの方法がないので外せません')
    if (!linked.identityId || !(await unlinkIdentity(auth.token, linked.identityId))) return fail(500, 'UNLINK_FAILED', 'LINE を外せませんでした')
    const revoked = await deauthorizeLineUser(config, exchanged.accessToken)
    await supabaseAdmin.from('audit_logs').insert({
      actor_user_id: auth.appUser.id,
      action: 'person.line_unlink',
      target_table: 'users',
      target_id: auth.appUser.id,
      metadata: { line: revoked },
    })
    return NextResponse.json({ ok: true, action: 'unlink', revoked: revoked !== 'failed' })
  }

  const started = await startWithdraw(auth.appUser.id, successors.data, withdrawErasure(auth.consents, state.eraseContents))
  if (!started.ok) {
    if (started.code === 'LAST_OWNER') return fail(409, 'LAST_OWNER', '次の管理者を選んでから退会してください')
    if (started.code === 'FAILED') return fail(400, started.detail ?? 'FAILED', '退会できませんでした')
    return fail(500, 'SERVER', 'サーバーエラーが発生しました')
  }
  const revoked = await deauthorizeLineUser(config, exchanged.accessToken)
  await finishWithdraw(auth.appUser.id, auth.authUser.id, { line: revoked }, started)
  return NextResponse.json({ ok: true, action: 'withdraw', revoked: revoked !== 'failed' })
}
