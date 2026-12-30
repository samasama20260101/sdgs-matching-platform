'use client'

// リンクの札の画像。読めなかったら場所ごと出さない(札は題と説明だけになる)
import { useState } from 'react'

export function LinkCardImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <div className="aspect-[1.91/1] w-full shrink-0 bg-kinari-deep sm:aspect-auto sm:w-44">
      {/* eslint-disable-next-line @next/next/no-img-element -- このサーバーが読んで渡す画像。大きさを変える処理を通さない */}
      <img
        // 画面が動き出す前に読み終えて失敗していると onError が来ないので、そのときはここで気づく
        ref={(img) => { if (img?.complete && img.currentSrc && img.naturalWidth === 0) setFailed(true) }}
        src={src}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </div>
  )
}
