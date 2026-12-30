'use client'

// 退会が済んだことを、移った先のトップで 1 回だけ出すための印。
//   - このタブのメモリにだけ置く。URL にも端末の保存にも書かないので、読み込み直したとき・URL を直接開いたとき・ほかの人が開いたときには出ない
//   - 付けるのは、退会の API が通ったあとだけ(/me/withdraw と、LINE で確認して退会する /auth/line)
import { useEffect, useState } from 'react'

let withdrawn = false

export function markWithdrawn() {
  withdrawn = true
}

// トップが使う。印は、読んだときに消す。読み上げる欄が先に画面にないと読まれないので、文は少しあとに出す
export function useWithdrawnNotice(): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => {
      if (withdrawn) setShown(true)
      withdrawn = false
    }, 100)
    return () => clearTimeout(id)
  }, [])
  return shown
}
