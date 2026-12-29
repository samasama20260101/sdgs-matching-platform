'use client'

// 画面を作れなかったとき(サーバーや部品の誤り)の画面。誤りの中身は出さない(記録は、いままでどおりサーバーのログに残る)。
// ログインや言語の仕組みが壊れていても出せるように、それを使う部品(AppHeader・Link)を置かず、文は外から受け取る。
// 入口へは、読み込み直して移る(壊れた状態を持ち越さない)
import { ButtonAnchor } from './ButtonLink'
import { Mark } from './Mark'
import { Button, Heading, Lead } from './ui'

export type ErrorText = { title: string; lead: string; retry: string; toTop: string }

export function ErrorScreen({ text, top, onRetry }: { text: ErrorText; top: string; onRetry: () => void }) {
  return (
    <div className="app-frame min-h-dvh bg-paper text-body text-ink">
      <main className="flex min-h-dvh flex-col justify-center gap-8 py-8">
        <span className="flex items-center gap-2">
          <Mark />
          <span className="font-logo text-lead font-[700]">明日もsamasama</span>
        </span>
        <div role="alert" className="flex flex-col gap-2">
          <Heading className="text-balance [word-break:auto-phrase]">{text.title}</Heading>
          <Lead className="[word-break:auto-phrase]">{text.lead}</Lead>
        </div>
        <div className="flex flex-wrap gap-4">
          <Button onClick={onRetry}>{text.retry}</Button>
          <ButtonAnchor href={top} variant="outline">{text.toTop}</ButtonAnchor>
        </div>
      </main>
    </div>
  )
}
