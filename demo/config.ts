// 見た目の刷新案(#219)の見本版の置き場所。ログインも DB も使わず、データはブラウザの中の見本だけで動く
export const DEMO_ORIGIN = 'https://samasama-app-demo.samasama.workers.dev'

// supabase-js がログインの状態を置く localStorage の名前(NEXT_PUBLIC_SUPABASE_URL = DEMO_ORIGIN でビルドする)
export const SESSION_KEY = `sb-${new URL(DEMO_ORIGIN).hostname.split('.')[0]}-auth-token`
