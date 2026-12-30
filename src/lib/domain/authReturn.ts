// ログインの方法の画面(LINE・Google・Supabase)から戻るときの URL の決まり。
//   - URL に付いたセッションは、どの画面でも受け取らない。受け取るのは /auth/callback の使い捨ての code だけで、
//     この端末で始めたログインの控え(verifier)と合ったときだけセッションになる(src/lib/client/oauthLogin.ts)
//   - 受け取らないトークンは、画面の URL と履歴に残さない

const SESSION_KEYS = ['access_token', 'refresh_token', 'provider_token', 'provider_refresh_token'] as const
// 自分のドメインの Google のログイン(#183)の ID トークン。/auth/callback だけが読み、読んだら自分で消す
const GOOGLE_KEY = 'google_credential'

// ほかのスクリプトより先に URL からトークンを消す小さなスクリプト(layout の <head> のいちばん上に入れる)。
// あとから消すと、Next.js が読み込んだときの URL を覚えていて書き戻すことがある。
// エラーの印(error_code など)は「マイページ」が読むので、トークンがないときは触らない
export function dropUrlTokensScript(): string {
  return `try{(function(){var u=new URL(location.href),q=u.searchParams,h=new URLSearchParams(u.hash.slice(1)),k=${JSON.stringify(SESSION_KEYS)};`
    + `var inHash=k.some(function(n){return h.has(n)})||(h.has(${JSON.stringify(GOOGLE_KEY)})&&!/\\/auth\\/callback\\/?$/.test(u.pathname)),inQuery=k.some(function(n){return q.has(n)});`
    + `if(!inHash&&!inQuery)return;if(inHash)u.hash="";if(inQuery)k.forEach(function(n){q.delete(n)});history.replaceState(history.state,"",u.href)})()}catch(e){}`
}
