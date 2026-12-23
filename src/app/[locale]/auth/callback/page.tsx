'use client'

// メールのリンクと Google・LINE から戻る先。セッションの受け取りは supabase-js が URL から行う(detectSessionInUrl)。
// 自分のドメインの Google のログイン(?via=google、#183)だけは、渡された ID トークンをここで Supabase に渡す
// 受け取れたら /start に送り(ログインの前にいた画面を next で渡す)、はじめの質問がまだならそこで聞く
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { supabase } from '@/lib/supabase/client'
import { useRouter } from '@/i18n/navigation'
import { loginPathFor, safeNext } from '@/lib/domain/safeNext'
import { finishGoogleLogin, readGooglePending } from '@/lib/client/googleLogin'
import { useStoredValue } from '@/lib/client/storedValue'
import { LAST_LOGIN_KEY } from '@/lib/domain/lineLogin'
import { Button, Lead, Screen, Spinner } from '@/components/app/ui'

export default function AuthCallbackPage() {
  const router = useRouter()
  const t = useTranslations('app.start')
  // うまくいかなかったときに戻る先(null のあいだは処理中)
  const [failedTo, setFailedTo] = useState<string | null>(null)
  const [, setLastLogin] = useStoredValue(LAST_LOGIN_KEY)

  useEffect(() => {
    let done = false
    const query = new URLSearchParams(window.location.search)
    const viaGoogle = query.get('via') === 'google'
    // ログインの前にいた画面(/start が ?next= で渡したもの。via=google では端末に置いたもの)へ、/start を通して戻る
    const back = loginPathFor(safeNext(viaGoogle ? readGooglePending()?.next : query.get('next')))
    const go = () => {
      if (done) return
      done = true
      // LINE で入れたら、この端末で LINE を使ったと覚える(次から海外・英語の画面でも LINE を出す、#181)
      if (query.get('via') === 'line') setLastLogin('line')
      router.replace(back)
    }
    // 時間がかかっていても、あとから受け取れたら go() で進む
    const timer = window.setTimeout(() => { if (!done) setFailedTo(viaGoogle ? back : '/start') }, 8000)
    if (viaGoogle) {
      let alive = true
      void finishGoogleLogin().then((ok) => {
        if (!alive) return
        if (ok) go()
        else setFailedTo(back)
      })
      return () => {
        alive = false
        window.clearTimeout(timer)
      }
    }
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) go()
    })
    void supabase.auth.getSession().then(({ data }) => { if (data.session) go() })
    return () => {
      sub.subscription.unsubscribe()
      window.clearTimeout(timer)
    }
  }, [router, setLastLogin])

  return (
    <Screen>
      <div className="flex flex-col gap-4 pt-20">
        {failedTo ? (
          <>
            <Lead>{t('callbackFailed')}</Lead>
            <Button variant="night" onClick={() => router.replace(failedTo)}>{t('backToStart')}</Button>
          </>
        ) : (
          <Spinner />
        )}
      </div>
    </Screen>
  )
}
