'use client'

// Google・LINE から戻る先。URL に付いた使い捨ての code を、このブラウザで始めたログインのときだけセッションに替える(finishOAuthLogin)。
// 自分のドメインの Google のログイン(?via=google、#183)だけは、渡された ID トークンをここで Supabase に渡す。
// メールはコードだけでリンクを載せないので、ここには戻らない
// 受け取れたら /start に送り(ログインの前にいた画面を next で渡す)、はじめの質問がまだならそこで聞く
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { supabase } from '@/lib/supabase/client'
import { useRouter } from '@/i18n/navigation'
import { loginPathFor, safeNext } from '@/lib/domain/safeNext'
import { finishGoogleLogin, readGooglePending } from '@/lib/client/googleLogin'
import { finishOAuthLogin } from '@/lib/client/oauthLogin'
import { useStoredValue } from '@/lib/client/storedValue'
import { LAST_LOGIN_KEY } from '@/lib/domain/lineLogin'
import { useSession } from '@/components/app/SessionProvider'
import { Button, Lead, Screen, Spinner } from '@/components/app/ui'

export default function AuthCallbackPage() {
  const router = useRouter()
  const t = useTranslations('app.start')
  const { refresh } = useSession()
  // うまくいかなかったときに戻る先(null のあいだは処理中)
  const [failedTo, setFailedTo] = useState<string | null>(null)
  // LINE から、始めた窓と別のブラウザに戻ってきた(ホーム画面から開いたアプリで始めて、Safari に戻ったなど)
  const [otherBrowser, setOtherBrowser] = useState(false)
  const [, setLastLogin] = useStoredValue(LAST_LOGIN_KEY)

  useEffect(() => {
    let alive = true
    const query = new URLSearchParams(window.location.search)
    const viaGoogle = query.get('via') === 'google'
    // ログインの前にいた画面(/start が ?next= で渡したもの。via=google では端末に置いたもの)へ、/start を通して戻る
    const back = loginPathFor(safeNext(viaGoogle ? readGooglePending()?.next : query.get('next')))
    // 時間がかかっていても、あとから受け取れたら進む
    const timer = window.setTimeout(() => setFailedTo(back), 8000)
    const finish = async () => {
      const outcome = viaGoogle ? null : await finishOAuthLogin()
      let ok = outcome === null ? await finishGoogleLogin() : outcome === 'done'
      // 受け取れなくても、もうログインしている人(読み直した・開き直した)はそのまま進める
      if (!ok && !viaGoogle) ok = Boolean((await supabase.auth.getSession()).data.session)
      if (!alive) return
      window.clearTimeout(timer)
      if (!ok) {
        setOtherBrowser(outcome === 'otherBrowser' && query.get('via') === 'line')
        setFailedTo(back)
        return
      }
      // LINE で入れたら、この端末で LINE を使ったと覚える(次から海外・英語の画面でも LINE を出す、#181)
      if (query.get('via') === 'line') setLastLogin('line')
      // code で受け取ったセッションは別のクライアントが保存したので、全画面で使う側に読み直してもらう。待たずに移り、続きは /start が案内する
      if (!viaGoogle) void refresh()
      router.replace(back)
    }
    void finish()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [router, setLastLogin, refresh])

  return (
    <Screen>
      <div className="flex flex-col gap-4 pt-20">
        {failedTo ? (
          <>
            <Lead>{otherBrowser ? t('callbackOtherBrowser') : t('callbackFailed')}</Lead>
            <Button variant="night" onClick={() => router.replace(failedTo)}>{t('backToStart')}</Button>
          </>
        ) : (
          <Spinner />
        )}
      </div>
    </Screen>
  )
}
