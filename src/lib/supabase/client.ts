import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables')
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    // URL に付いたセッションは受け取らない。ログインの往復は src/lib/client/oauthLogin.ts が受け持つ
    detectSessionInUrl: false,
  },
})

// 無効なRefresh Tokenエラーを自動クリアするリスナー
// ブラウザ環境でのみ実行
if (typeof window !== 'undefined') {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' && !session) {
      // リフレッシュ失敗 → セッションをクリア
      supabase.auth.signOut()
    }
  })

  // 起動時に無効なセッションをチェック
  supabase.auth.getSession().catch(() => {
    supabase.auth.signOut()
  })
}
