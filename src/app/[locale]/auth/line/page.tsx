'use client'

// LINE に入り直したあとに戻る先(#181)。退会と「LINE を外す」の前に、LINE の権限を取り消すために入り直してもらう。
// LINE が付けた code と state をそのまま /api/me/line/complete に渡し、結果に合わせて「マイページ」かトップへ移る。
// コードは 1 回しか使えないので、二重に送らない(開発時の副作用の二度呼びは startedRef で止める。読み直したときは LINE が断るので「確かめられませんでした」になる)
import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { apiFetch, ApiError } from '@/lib/client/api'
import { takeSuccessors } from '@/lib/client/lineLogin'
import { markWithdrawn } from '@/lib/client/withdrawnNotice'
import { useRouter } from '@/i18n/navigation'
import { useSession } from '@/components/app/SessionProvider'
import { SessionTrouble } from '@/components/app/RequireMe'
import { Button, Lead, Screen, Spinner } from '@/components/app/ui'

export default function LineReauthPage() {
  const t = useTranslations('app.me')
  const tWithdraw = useTranslations('app.withdraw')
  const tStart = useTranslations('app.start')
  const router = useRouter()
  const { state, signOut, refresh } = useSession()
  const [failure, setFailure] = useState<string | null>(null)
  // 退会が済んだ(このあとログアウトする)
  const [withdrawn, setWithdrawn] = useState(false)
  // LINE から code が付いて戻った。code は下で URL から消すので、開いたときの値を覚える
  const [cameBack] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('code'))
  const startedRef = useRef(false)
  const signedOutRef = useRef(false)

  useEffect(() => {
    // 読めていないあいだは待つ(ここで離れると、1 回しか使えないコードを捨ててしまう)
    if (state.status === 'loading' || state.status === 'unavailable') return
    // 案内を出しているあいだに、別のタブでログインした。code はもう使わないので、「マイページ」からやり直してもらう
    if (signedOutRef.current && state.status !== 'anonymous') {
      router.replace(state.status === 'ready' ? '/me' : '/start')
      return
    }
    if (startedRef.current) return
    startedRef.current = true
    const query = new URLSearchParams(window.location.search)
    const code = query.get('code')
    const stateParam = query.get('state')
    // LINE の画面で取りやめた(error=access_denied など)
    if (query.get('error') || !code || !stateParam) {
      router.replace('/me?line=cancelled')
      return
    }
    // ログインしていないので続けられない(下の案内を出す)。使わなかった code と state を、URL と履歴に残さない
    if (state.status === 'anonymous') {
      signedOutRef.current = true
      window.history.replaceState(window.history.state, '', window.location.pathname)
      return
    }
    if (state.status !== 'ready') {
      router.replace('/start')
      return
    }
    void apiFetch<{ action: 'unlink' | 'withdraw' }>('/api/me/line/complete', { method: 'POST', json: { code, state: stateParam, successors: takeSuccessors() } })
      .then(async (res) => {
        if (res.action === 'withdraw') {
          setWithdrawn(true)
          await signOut()
          markWithdrawn()
          router.replace('/')
        } else {
          // 画面の中の移動で戻るので、共有している「マイページ」の情報(ログインの方法)を読み直してから移る
          await refresh()
          router.replace('/me?line=unlinked')
        }
      })
      .catch((e: unknown) => {
        const code = e instanceof ApiError ? e.code : undefined
        setFailure(code === 'LINE_MISMATCH' ? t('lineMismatch')
          : code === 'LAST_OWNER' ? tWithdraw('needSuccessor')
            : t('lineFailed'))
      })
  }, [state.status, router, signOut, refresh, t, tWithdraw])

  // 戻ってきたがログインしていない: LINE の画面にいるあいだにログインが切れたか、始めた窓と別のブラウザに戻ってきた(ホーム画面から開いたアプリで始めて、Safari に戻ったなど)
  const signedOut = state.status === 'anonymous' && !withdrawn && cameBack

  return (
    <Screen>
      <div className="flex flex-col gap-4 pt-20">
        {signedOut ? (
          <>
            <Lead>{tStart('lineSignedOut')}</Lead>
            <Button variant="night" onClick={() => router.replace('/start')}>{tStart('backToStart')}</Button>
          </>
        ) : failure ? (
          <>
            <Lead>{failure}</Lead>
            <Button variant="night" onClick={() => router.replace('/me')}>{t('backToMe')}</Button>
          </>
        ) : state.status === 'unavailable' ? (
          <SessionTrouble />
        ) : (
          <Spinner />
        )}
      </div>
    </Screen>
  )
}
