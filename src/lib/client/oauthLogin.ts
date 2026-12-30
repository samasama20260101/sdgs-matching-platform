'use client'

// LINE・Google(今までの方式)でログインする往復。始めるときに使い捨ての控え(verifier)をこのブラウザに置き、
// 戻ってきた code は、その控えがあるときだけセッションに替わる(PKCE)。控えのないブラウザでは入れない。
//   - 控えは localStorage に置く。スマホの LINE のアプリからは新しいタブに戻ることがあり、タブごとの保存では続けられない
//   - ホーム画面から開いたアプリの保存は Safari と分かれているので、LINE のアプリに切り替えさせない(lineLogin.ts の lineLoginParams)
//   - 別のブラウザ(アプリの中のブラウザなど)に戻ったときは入れないので、/auth/callback がやり直しを案内する
//   - いつもの supabase(src/lib/supabase/client.ts)の方式は変えず、この往復だけを別に作る。メールのコードと
//     メールアドレスの変更は、確かめてある今の方式のまま動かすため
import { createClient, isAuthPKCECodeVerifierMissingError } from '@supabase/supabase-js'

type OAuthRequest = { provider: 'google' | 'custom:line'; redirectTo: string; queryParams?: Record<string, string> }

// 保存の場所(キー)はいつもの supabase と同じ既定の値なので、受け取ったセッションはそのまま全画面で使われる
async function withOAuthClient<T>(run: (auth: ReturnType<typeof createClient>['auth']) => Promise<T>): Promise<T> {
  const { auth } = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: 'pkce', detectSessionInUrl: false, autoRefreshToken: false, persistSession: true },
  })
  try {
    return await run(auth)
  } finally {
    await auth.dispose()
  }
}

// ログインの画面へ移る。移れなかったら false
export async function startOAuthLogin({ provider, redirectTo, queryParams }: OAuthRequest): Promise<boolean> {
  const { error } = await withOAuthClient((auth) => auth.signInWithOAuth({ provider, options: { redirectTo, queryParams } }))
  return !error
}

// done: ログインできた / otherBrowser: 控えがない(始めた窓と別のブラウザに戻った)/ failed: ほかの理由
export type OAuthOutcome = 'done' | 'otherBrowser' | 'failed'
let finishing: Promise<OAuthOutcome> | null = null

// /auth/callback で、戻ってきた code をセッションに替える。code は 1 回しか使えないので、すぐアドレスから消し、
// 2 回呼ばれても(開発中の二重の実行)処理は 1 回だけ
export function finishOAuthLogin(): Promise<OAuthOutcome> {
  finishing ??= (async () => {
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    if (!code) return 'failed'
    url.searchParams.delete('code')
    window.history.replaceState(window.history.state, '', url.toString())
    const { error } = await withOAuthClient((auth) => auth.exchangeCodeForSession(code))
    if (!error) return 'done'
    console.warn('[oauth] sign-in:', error.code ?? error.status, error.message)
    return isAuthPKCECodeVerifierMissingError(error) ? 'otherBrowser' : 'failed'
  })().catch((): OAuthOutcome => 'failed')
  return finishing
}
