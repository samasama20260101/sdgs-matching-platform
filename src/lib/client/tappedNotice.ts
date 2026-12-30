'use client'

// iPhone のホーム画面のアプリで、通知を押して開いたのに行き先へ移っていなければ、画面の側で移す。
// アプリを終了してアイコンから開き直したあとは、押したことが public/sw.js に届かない(iPhone 16・iOS 27.2 の実機で確かめた)
import { isIosHomeScreenApp } from '@/lib/client/homeScreen'
import { tappedNoticeUrl, type NoticeNote } from '@/lib/domain/tappedNotice'

// 押したことが sw.js に届いたときは、sw.js が控えを消して画面を移す。それを待つ
const WAIT_MS = 500

// 控えの置き場所は public/sw.js と同じ(名前もそろえる)。開いたままにすると、ほかの画面や sw.js を待たせることがあるので、毎回閉じる
function withNote<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('notice', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('last')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const db = opening.result
      const work = db.transaction('last', mode)
      const asked = run(work.objectStore('last'))
      work.oncomplete = () => { db.close(); resolve(asked.result) }
      work.onabort = () => { db.close(); reject(work.error) }
    }
  })
}

export async function forgetNotice(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  await withNote('readwrite', (store) => store.delete('last')).catch((e: unknown) => console.warn('[push] forget:', e))
}

async function follow(hiddenAt: number | null): Promise<void> {
  const note = (await withNote('readonly', (store) => store.get('last'))) as NoticeNote | null | undefined
  if (!note) return
  const registration = await navigator.serviceWorker.getRegistration('/')
  // iPhone では、同じ名札(tag)の通知も置き換わらずに残る。数ではなく、最後に出した通知そのものがあるかを見る
  const listed = (await registration?.getNotifications())?.some((n) => (n.data as { at?: number } | null)?.at === note.at) ?? false
  const url = tappedNoticeUrl(note, Date.now(), hiddenAt, listed)
  if (!url || document.visibilityState !== 'visible') return
  await forgetNotice()
  if (url !== window.location.href) window.location.assign(url)
}

// 戻り値で見るのをやめる
export function followTappedNotice(): () => void {
  if (!isIosHomeScreenApp() || typeof indexedDB === 'undefined' || !('serviceWorker' in navigator)) return () => undefined
  let hiddenAt: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = () => { timer = setTimeout(() => { follow(hiddenAt).catch((e: unknown) => console.warn('[push] tapped:', e)) }, WAIT_MS) }
  const onVisibility = () => {
    clearTimeout(timer)
    if (document.visibilityState === 'visible') look()
    else hiddenAt = Date.now()
  }
  look()
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
