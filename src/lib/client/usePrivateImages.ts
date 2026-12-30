'use client'

// 見てよい人にだけ返す画像を、画面を開いているあいだだけ持つ。同じ画像を何か所に出しても、読むのは 1 回。
// 返すのは、読めた画像の API の道(path)→ 画面の中だけのアドレス。画面を離れたら捨てる
import { useEffect, useState } from 'react'
import { fetchPrivateImage } from '@/lib/client/api'

const NONE: ReadonlyMap<string, string> = new Map()

export function usePrivateImages(paths: readonly string[]): ReadonlyMap<string, string> {
  const key = [...new Set(paths)].sort().join(' ')
  const [images, setImages] = useState(NONE)
  useEffect(() => {
    if (key === '') return
    const stop = new AbortController()
    const urls: string[] = []
    const read = async (path: string) => {
      const url = await fetchPrivateImage(path, stop.signal).catch(() => null)
      if (url && stop.signal.aborted) URL.revokeObjectURL(url)
      else if (url) urls.push(url)
      return [path, url] as const
    }
    void Promise.all(key.split(' ').map(read)).then((list) => {
      if (!stop.signal.aborted) setImages(new Map(list.flatMap(([path, url]) => (url ? [[path, url] as const] : []))))
    })
    return () => {
      stop.abort()
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [key])
  return images
}

// 申し出た個人の支え手の顔写真を読む道
export const facePhotoPath = (caseId: string, offerId: string) => `/api/cases/${caseId}/offers/${offerId}/photo`
