'use client'

// 送信に付ける印。受け付けられるまで同じ印で送り、受け付けられたら新しくする(src/lib/domain/submission.ts)
import { useState } from 'react'

export function newSubmissionId(): string {
  return crypto.randomUUID()
}

// 押すたびに作らず、画面が 1 つ持つ。渡した処理が失敗したら同じ印のまま、通ったら次の送信のために新しくする
export function useSubmission(): <T>(send: (submissionId: string) => Promise<T>) => Promise<T> {
  const [submit] = useState(() => {
    let current: string | null = null
    return async <T,>(send: (submissionId: string) => Promise<T>): Promise<T> => {
      current ??= newSubmissionId()
      const result = await send(current)
      current = null
      return result
    }
  })
  return submit
}
